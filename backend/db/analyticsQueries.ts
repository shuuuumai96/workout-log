import { and, asc, eq, gt, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import {
  GRAMS_PER_KG,
  METERS_PER_KM,
  OPEN_DATE_END,
} from '../../shared/domain.js';
import { groupBy } from '../../shared/recordIndex.js';
import type { AnalyticsOverviewData } from '../../shared/schemas.js';
import { SET_TYPES } from '../../shared/setFields.js';
import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  ExerciseAnalyticsSource,
} from '../domain/repositories.js';
import {
  cardioSets,
  exercises,
  linkMetrics,
  strengthSets,
  workoutExercises,
  workoutSessions,
} from './schema.js';
import {
  SET_HAS_INPUT,
  readRevision,
  readSetsByLinkIds,
  type DbExecutor,
} from './shared.js';

const ONE_RM_DIVISOR = 40;
const ONE_RM_SCALE = GRAMS_PER_KG * ONE_RM_DIVISOR;

type DailyAnalyticsTotals = {
  volume: number;
  max_weight: number;
  estimated_1rm: number;
  reps: number;
  sets: number;
  distance_km: number;
  duration_seconds: number;
};

function emptyDailyTotals(): DailyAnalyticsTotals {
  return {
    volume: 0,
    max_weight: 0,
    estimated_1rm: 0,
    reps: 0,
    sets: 0,
    distance_km: 0,
    duration_seconds: 0,
  };
}

const compareCodeUnits = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * 日別の分析サマリーを返す（公開分析API向け）。
 * ウォームアップを除いたセットを集計し、指定期間内にセッションが存在する日付を昇順で返す。
 */
export function readAnalyticsSummary(
  db: DbExecutor,
  options: AnalyticsQueryOptions = {},
) {
  const start = options.start || '';
  const end = options.end || OPEN_DATE_END;
  const exerciseId = options.exercise_id || '';
  const muscle = options.muscle || '';
  const completionMode = options.completion || 'completed';

  const sessions = db
    .select({ local_date: workoutSessions.local_date })
    .from(workoutSessions)
    .where(
      and(
        gte(workoutSessions.local_date, start),
        lte(workoutSessions.local_date, end),
      ),
    )
    .orderBy(asc(workoutSessions.local_date))
    .all();

  if (sessions.length === 0) {
    return [];
  }

  let filteredExerciseIds: string[] | undefined;
  let queryStrength = true;
  let queryCardio = true;

  if (exerciseId) {
    const exercise = db
      .select({
        muscle_group: exercises.muscle_group,
        tracking_type: exercises.tracking_type,
      })
      .from(exercises)
      .where(eq(exercises.id, exerciseId))
      .get();

    if (!exercise || (muscle && exercise.muscle_group !== muscle)) {
      return sessions.map(({ local_date }) => ({
        date: local_date,
        ...emptyDailyTotals(),
        training_days: 0,
      }));
    }

    filteredExerciseIds = [exerciseId];
    queryStrength = exercise.tracking_type === 'strength';
    queryCardio = exercise.tracking_type === 'cardio';
  } else if (muscle) {
    const matched = db
      .select({ id: exercises.id })
      .from(exercises)
      .where(eq(exercises.muscle_group, muscle))
      .all();

    if (matched.length === 0) {
      return sessions.map(({ local_date }) => ({
        date: local_date,
        ...emptyDailyTotals(),
        training_days: 0,
      }));
    }

    filteredExerciseIds = matched.map((row) => row.id);
  }

  const totalsByDate = new Map<string, DailyAnalyticsTotals>();

  // 完了済みモードは事前集計済みlink_metricsだけで完結するため、セットテーブル走査を避ける
  if (completionMode === 'completed') {
    const rows = db
      .select({
        local_date: linkMetrics.local_date,
        sets: sql<number>`SUM(${linkMetrics.non_warmup_completed_sets})`,
        volume_g: sql<number>`SUM(${linkMetrics.non_warmup_completed_volume_g})`,
        max_weight_g: sql<number>`COALESCE(MAX(${linkMetrics.non_warmup_completed_max_g}), 0)`,
        max_1rm_x40g: sql<number>`MAX(${linkMetrics.non_warmup_completed_1rm_x40g})`,
        reps: sql<number>`SUM(${linkMetrics.non_warmup_completed_reps})`,
        distance_m: sql<number>`SUM(${linkMetrics.non_warmup_completed_distance_m})`,
        duration_seconds: sql<number>`SUM(${linkMetrics.non_warmup_completed_duration_s})`,
      })
      .from(linkMetrics)
      .where(
        and(
          gte(linkMetrics.local_date, start),
          lte(linkMetrics.local_date, end),
          gt(linkMetrics.non_warmup_completed_sets, 0),
          filteredExerciseIds
            ? inArray(linkMetrics.exercise_id, filteredExerciseIds)
            : undefined,
        ),
      )
      .groupBy(linkMetrics.local_date)
      .all();

    for (const row of rows) {
      totalsByDate.set(row.local_date, {
        volume: row.volume_g / GRAMS_PER_KG,
        max_weight: row.max_weight_g / GRAMS_PER_KG,
        estimated_1rm: row.max_1rm_x40g / ONE_RM_SCALE,
        reps: row.reps,
        sets: row.sets,
        distance_km: row.distance_m / METERS_PER_KM,
        duration_seconds: row.duration_seconds,
      });
    }

    return sessions.map(({ local_date }) => {
      const totals = totalsByDate.get(local_date) ?? emptyDailyTotals();

      return {
        date: local_date,
        ...totals,
        training_days: Number(totals.sets > 0),
      };
    });
  }

  const exerciseFilter = filteredExerciseIds
    ? inArray(workoutExercises.exercise_id, filteredExerciseIds)
    : undefined;

  if (queryStrength) {
    const isWeighted = sql`${exercises.tracking_type} != 'cardio' AND ${exercises.equipment} NOT IN ('bodyweight', 'assisted', 'cardio') AND ${exercises.uses_assistance} = 0`;
    const strengthRows = db
      .select({
        local_date: workoutSessions.local_date,
        sets: sql<number>`COUNT(*)`,
        volume_g: sql<number>`COALESCE(SUM(CASE WHEN ${isWeighted} THEN COALESCE(${strengthSets.weight_g}, 0) * COALESCE(${strengthSets.reps}, 0) ELSE 0 END), 0)`,
        max_weight_g: sql<number>`COALESCE(MAX(CASE WHEN ${isWeighted} THEN COALESCE(${strengthSets.weight_g}, 0) ELSE 0 END), 0)`,
        max_1rm_x40g: sql<number>`COALESCE(MAX(CASE WHEN ${isWeighted} THEN COALESCE(${strengthSets.weight_g}, 0) * (${ONE_RM_DIVISOR} + COALESCE(${strengthSets.reps}, 0)) ELSE 0 END), 0)`,
        reps: sql<number>`COALESCE(SUM(CASE WHEN ${exercises.tracking_type} != 'cardio' AND ${exercises.equipment} != 'cardio' THEN COALESCE(${strengthSets.reps}, 0) ELSE 0 END), 0)`,
      })
      .from(workoutSessions)
      .innerJoin(
        workoutExercises,
        eq(workoutExercises.session_id, workoutSessions.id),
      )
      .innerJoin(exercises, eq(exercises.id, workoutExercises.exercise_id))
      .innerJoin(
        strengthSets,
        eq(strengthSets.workout_exercise_id, workoutExercises.id),
      )
      .where(
        and(
          gte(workoutSessions.local_date, start),
          lte(workoutSessions.local_date, end),
          exerciseFilter,
          ne(strengthSets.set_type, SET_TYPES.WARMUP),
          completionMode === 'incomplete'
            ? eq(strengthSets.is_completed, false)
            : undefined,
          SET_HAS_INPUT,
        ),
      )
      .groupBy(workoutSessions.local_date)
      .all();

    for (const row of strengthRows) {
      totalsByDate.set(row.local_date, {
        volume: row.volume_g / GRAMS_PER_KG,
        max_weight: row.max_weight_g / GRAMS_PER_KG,
        estimated_1rm: row.max_1rm_x40g / ONE_RM_SCALE,
        reps: row.reps,
        sets: row.sets,
        distance_km: 0,
        duration_seconds: 0,
      });
    }
  }

  if (queryCardio) {
    const isCardio = sql`${exercises.tracking_type} = 'cardio' OR ${exercises.equipment} = 'cardio'`;
    const cardioRows = db
      .select({
        local_date: workoutSessions.local_date,
        sets: sql<number>`COUNT(*)`,
        distance_m: sql<number>`COALESCE(SUM(CASE WHEN ${isCardio} THEN COALESCE(${cardioSets.distance_m}, 0) ELSE 0 END), 0)`,
        duration_seconds: sql<number>`COALESCE(SUM(CASE WHEN ${isCardio} THEN COALESCE(${cardioSets.duration_seconds}, 0) ELSE 0 END), 0)`,
      })
      .from(workoutSessions)
      .innerJoin(
        workoutExercises,
        eq(workoutExercises.session_id, workoutSessions.id),
      )
      .innerJoin(exercises, eq(exercises.id, workoutExercises.exercise_id))
      .innerJoin(
        cardioSets,
        eq(cardioSets.workout_exercise_id, workoutExercises.id),
      )
      .where(
        and(
          gte(workoutSessions.local_date, start),
          lte(workoutSessions.local_date, end),
          exerciseFilter,
          ne(cardioSets.set_type, SET_TYPES.WARMUP),
          completionMode === 'incomplete'
            ? eq(cardioSets.is_completed, false)
            : undefined,
          SET_HAS_INPUT,
        ),
      )
      .groupBy(workoutSessions.local_date)
      .all();

    for (const row of cardioRows) {
      const existing = totalsByDate.get(row.local_date);
      const distanceKm = row.distance_m / METERS_PER_KM;

      if (existing) {
        existing.sets += row.sets;
        existing.distance_km += distanceKm;
        existing.duration_seconds += row.duration_seconds;
      } else {
        totalsByDate.set(row.local_date, {
          ...emptyDailyTotals(),
          sets: row.sets,
          distance_km: distanceKm,
          duration_seconds: row.duration_seconds,
        });
      }
    }
  }

  return sessions.map(({ local_date }) => {
    const totals = totalsByDate.get(local_date) ?? emptyDailyTotals();

    return {
      date: local_date,
      ...totals,
      training_days: Number(totals.sets > 0),
    };
  });
}

/**
 * 分析全体ビュー用の集計を `link_metrics` から算出する。
 * 部位フィルタ指定時も `muscles` は期間全体の部位バランスを返し、UI上で他部位へ切り替えられる状態を保つ。
 */
export function readAnalyticsOverview(
  db: DbExecutor,
  options: AnalyticsOverviewQueryOptions = {},
): AnalyticsOverviewData {
  const start = options.start || '';
  const end = options.end || OPEN_DATE_END;
  const muscle = options.muscle || '';
  const revision = readRevision(db);

  const activeRows = db
    .select({
      exercise_id: linkMetrics.exercise_id,
      last_date: sql<string>`MAX(${linkMetrics.local_date})`,
      total_days: sql<number>`COUNT(DISTINCT ${linkMetrics.local_date})`,
    })
    .from(linkMetrics)
    .where(gt(linkMetrics.non_warmup_completed_sets, 0))
    .groupBy(linkMetrics.exercise_id)
    .all();

  const active_exercises = activeRows.sort(
    (a, b) =>
      compareCodeUnits(b.last_date, a.last_date) ||
      b.total_days - a.total_days ||
      compareCodeUnits(a.exercise_id, b.exercise_id),
  );

  const muscleRows = db
    .select({
      muscle_group: exercises.muscle_group,
      sets: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_sets}), 0)`,
      volume_g: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_volume_g}), 0)`,
      duration_seconds: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_duration_s}), 0)`,
      distance_m: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_distance_m}), 0)`,
      exercise_count: sql<number>`COUNT(DISTINCT ${linkMetrics.exercise_id})`,
    })
    .from(linkMetrics)
    .innerJoin(exercises, eq(exercises.id, linkMetrics.exercise_id))
    .where(
      and(
        gte(linkMetrics.local_date, start),
        lte(linkMetrics.local_date, end),
        gt(linkMetrics.non_warmup_completed_sets, 0),
      ),
    )
    .groupBy(exercises.muscle_group)
    .all();

  const muscles = muscleRows
    .map((row) => ({
      muscle_group: row.muscle_group,
      sets: row.sets,
      volume: row.volume_g / GRAMS_PER_KG,
      duration_seconds: row.duration_seconds,
      distance_km: row.distance_m / METERS_PER_KM,
      exercise_count: row.exercise_count,
    }))
    .sort(
      (a, b) =>
        b.sets - a.sets || compareCodeUnits(a.muscle_group, b.muscle_group),
    );

  const isCardioSql = sql`(${exercises.tracking_type} = 'cardio' OR ${exercises.equipment} = 'cardio')`;
  const dailyRows = db
    .select({
      date: linkMetrics.local_date,
      sets: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_sets}), 0)`,
      strength_sets: sql<number>`COALESCE(SUM(CASE WHEN NOT ${isCardioSql} THEN ${linkMetrics.non_warmup_completed_sets} ELSE 0 END), 0)`,
      cardio_sets: sql<number>`COALESCE(SUM(CASE WHEN ${isCardioSql} THEN ${linkMetrics.non_warmup_completed_sets} ELSE 0 END), 0)`,
      volume_g: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_volume_g}), 0)`,
      reps: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_reps}), 0)`,
      distance_m: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_distance_m}), 0)`,
      duration_seconds: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_duration_s}), 0)`,
    })
    .from(linkMetrics)
    .innerJoin(exercises, eq(exercises.id, linkMetrics.exercise_id))
    .where(
      and(
        gte(linkMetrics.local_date, start),
        lte(linkMetrics.local_date, end),
        gt(linkMetrics.non_warmup_completed_sets, 0),
        muscle ? eq(exercises.muscle_group, muscle) : undefined,
      ),
    )
    .groupBy(linkMetrics.local_date)
    .orderBy(asc(linkMetrics.local_date))
    .all();

  const daily = dailyRows.map((row) => ({
    date: row.date,
    sets: row.sets,
    strength_sets: row.strength_sets,
    cardio_sets: row.cardio_sets,
    volume: row.volume_g / GRAMS_PER_KG,
    reps: row.reps,
    distance_km: row.distance_m / METERS_PER_KM,
    duration_seconds: row.duration_seconds,
  }));

  const exerciseRows = db
    .select({
      exercise_id: linkMetrics.exercise_id,
      days: sql<number>`COUNT(DISTINCT ${linkMetrics.local_date})`,
      sets: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_sets}), 0)`,
      volume_g: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_volume_g}), 0)`,
      max_weight_g: sql<number>`COALESCE(MAX(${linkMetrics.non_warmup_completed_max_g}), 0)`,
      max_1rm_x40g: sql<number>`COALESCE(MAX(${linkMetrics.non_warmup_completed_1rm_x40g}), 0)`,
      reps: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_reps}), 0)`,
      distance_m: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_distance_m}), 0)`,
      duration_seconds: sql<number>`COALESCE(SUM(${linkMetrics.non_warmup_completed_duration_s}), 0)`,
      last_date: sql<string>`MAX(${linkMetrics.local_date})`,
    })
    .from(linkMetrics)
    .innerJoin(exercises, eq(exercises.id, linkMetrics.exercise_id))
    .where(
      and(
        gte(linkMetrics.local_date, start),
        lte(linkMetrics.local_date, end),
        gt(linkMetrics.non_warmup_completed_sets, 0),
        muscle ? eq(exercises.muscle_group, muscle) : undefined,
      ),
    )
    .groupBy(linkMetrics.exercise_id)
    .all();

  const exerciseHighlights = exerciseRows
    .map((row) => ({
      exercise_id: row.exercise_id,
      days: row.days,
      sets: row.sets,
      volume: row.volume_g / GRAMS_PER_KG,
      max_weight: row.max_weight_g / GRAMS_PER_KG,
      estimated_1rm: row.max_1rm_x40g / ONE_RM_SCALE,
      reps: row.reps,
      distance_km: row.distance_m / METERS_PER_KM,
      duration_seconds: row.duration_seconds,
      last_date: row.last_date,
    }))
    .sort(
      (a, b) =>
        b.sets - a.sets ||
        compareCodeUnits(b.last_date, a.last_date) ||
        compareCodeUnits(a.exercise_id, b.exercise_id),
    );

  return {
    revision,
    daily,
    muscles,
    exercises: exerciseHighlights,
    active_exercises,
  };
}

/** 種目別詳細分析に必要な生データだけを取得する。セッション集計はサービス層へ委ねる。 */
/** 種目別分析の詳細算出に必要な、対象種目の全実施日とウォームアップ除外済みセットを返す。 */
export function readExerciseAnalyticsSource(
  db: DbExecutor,
  exerciseId: string,
): ExerciseAnalyticsSource {
  const revision = readRevision(db);
  const exercise =
    db.select().from(exercises).where(eq(exercises.id, exerciseId)).get() ??
    null;

  if (!exercise) {
    return { revision, exercise: null, links: [] };
  }

  const linkRows = db
    .select({
      id: workoutExercises.id,
      order_index: workoutExercises.order_index,
      date: workoutSessions.local_date,
    })
    .from(workoutExercises)
    .innerJoin(
      workoutSessions,
      eq(workoutSessions.id, workoutExercises.session_id),
    )
    .where(eq(workoutExercises.exercise_id, exerciseId))
    .all();

  if (linkRows.length === 0) {
    return { revision, exercise, links: [] };
  }

  const sets = readSetsByLinkIds(
    db,
    linkRows.map((row) => row.id),
  );
  const setsByLink = groupBy(sets, (set) => set.workout_exercise_id);

  return {
    revision,
    exercise,
    links: linkRows.map((row) => ({
      date: row.date,
      order_index: row.order_index,
      sets: setsByLink.get(row.id) ?? [],
    })),
  };
}
