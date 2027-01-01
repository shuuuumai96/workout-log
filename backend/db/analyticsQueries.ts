import { and, asc, eq, gt, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { GRAMS_PER_KG, METERS_PER_KM } from '../../shared/domain.js';
import { groupBy } from '../../shared/recordIndex.js';
import type { AnalyticsOverviewData } from '../../shared/schemas.js';
import { SET_TYPES } from '../../shared/setFields.js';
import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  ExerciseAnalyticsSource,
} from '../domain/repositories.js';
import { DateRange } from '../domain/values/DateRange.js';
import {
  cardioSets,
  exercises,
  linkMetrics,
  strengthSets,
  workoutExercises,
  workoutSessions,
} from './schema.js';
import { RevisionLedger } from './RevisionLedger.js';
import { SetTableGateway } from './SetTableGateway.js';
import type { DbExecutor } from './sqliteBatches.js';
import {
  EXERCISE_IS_CARDIO_SQL,
  EXERCISE_IS_STRENGTH_SQL,
  EXERCISE_IS_WEIGHTED_SQL,
  ONE_RM_DIVISOR,
  ONE_RM_SCALE,
  setHasInput,
} from './sqlRules.js';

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
  const range = options.range ?? new DateRange();
  const start = range.sqlStart();
  const end = range.sqlEnd();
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
    const strengthRows = db
      .select({
        local_date: workoutSessions.local_date,
        sets: sql<number>`COUNT(*)`,
        volume_g: sql<number>`COALESCE(SUM(CASE WHEN ${EXERCISE_IS_WEIGHTED_SQL} THEN COALESCE(${strengthSets.weight_g}, 0) * COALESCE(${strengthSets.reps}, 0) ELSE 0 END), 0)`,
        max_weight_g: sql<number>`COALESCE(MAX(CASE WHEN ${EXERCISE_IS_WEIGHTED_SQL} THEN COALESCE(${strengthSets.weight_g}, 0) ELSE 0 END), 0)`,
        max_1rm_x40g: sql<number>`COALESCE(MAX(CASE WHEN ${EXERCISE_IS_WEIGHTED_SQL} THEN COALESCE(${strengthSets.weight_g}, 0) * (${ONE_RM_DIVISOR} + COALESCE(${strengthSets.reps}, 0)) ELSE 0 END), 0)`,
        reps: sql<number>`COALESCE(SUM(CASE WHEN ${EXERCISE_IS_STRENGTH_SQL} THEN COALESCE(${strengthSets.reps}, 0) ELSE 0 END), 0)`,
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
          setHasInput(strengthSets),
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
    const cardioRows = db
      .select({
        local_date: workoutSessions.local_date,
        sets: sql<number>`COUNT(*)`,
        distance_m: sql<number>`COALESCE(SUM(CASE WHEN ${EXERCISE_IS_CARDIO_SQL} THEN COALESCE(${cardioSets.distance_m}, 0) ELSE 0 END), 0)`,
        duration_seconds: sql<number>`COALESCE(SUM(CASE WHEN ${EXERCISE_IS_CARDIO_SQL} THEN COALESCE(${cardioSets.duration_seconds}, 0) ELSE 0 END), 0)`,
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
          setHasInput(cardioSets),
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
 * 期間内の `muscles` / `daily` / `exercises` は主キー昇順（`local_date` 順）の単一範囲スキャンで
 * 1 パス同時集約し、3 回の重複 JOIN と `USE TEMP B-TREE` を排除する。
 */
export function readAnalyticsOverview(
  db: DbExecutor,
  options: AnalyticsOverviewQueryOptions = {},
): AnalyticsOverviewData {
  const range = options.range ?? new DateRange();
  const start = range.sqlStart();
  const end = range.sqlEnd();
  const muscle = options.muscle || '';
  const revision = new RevisionLedger(db).read().value;

  // 部分カバリングインデックス(WHERE non_warmup_completed_sets > 0)を確実に使うためリテラル条件を指定する
  const activeRows = db
    .select({
      exercise_id: linkMetrics.exercise_id,
      last_date: sql<string>`MAX(${linkMetrics.local_date})`,
      total_days: sql<number>`COUNT(DISTINCT ${linkMetrics.local_date})`,
    })
    .from(linkMetrics)
    .where(sql`${linkMetrics.non_warmup_completed_sets} > 0`)
    .groupBy(linkMetrics.exercise_id)
    .all();

  const active_exercises = activeRows.sort(
    (a, b) =>
      compareCodeUnits(b.last_date, a.last_date) ||
      b.total_days - a.total_days ||
      compareCodeUnits(a.exercise_id, b.exercise_id),
  );

  const exerciseMeta = new Map(
    db
      .select({
        id: exercises.id,
        muscle_group: exercises.muscle_group,
        tracking_type: exercises.tracking_type,
      })
      .from(exercises)
      .all()
      .map((row) => [row.id, row]),
  );

  const metricRows = db
    .select({
      local_date: linkMetrics.local_date,
      exercise_id: linkMetrics.exercise_id,
      sets: linkMetrics.non_warmup_completed_sets,
      volume_g: linkMetrics.non_warmup_completed_volume_g,
      max_weight_g: linkMetrics.non_warmup_completed_max_g,
      max_1rm_x40g: linkMetrics.non_warmup_completed_1rm_x40g,
      reps: linkMetrics.non_warmup_completed_reps,
      distance_m: linkMetrics.non_warmup_completed_distance_m,
      duration_s: linkMetrics.non_warmup_completed_duration_s,
    })
    .from(linkMetrics)
    .where(
      and(
        gte(linkMetrics.local_date, start),
        lte(linkMetrics.local_date, end),
        sql`${linkMetrics.non_warmup_completed_sets} > 0`,
      ),
    )
    .orderBy(asc(linkMetrics.local_date))
    .all();

  type MuscleAccumulator = {
    muscle_group: string;
    sets: number;
    volume_g: number;
    duration_seconds: number;
    distance_m: number;
    exerciseIds: Set<string>;
  };

  type DailyAccumulator = {
    date: string;
    sets: number;
    strength_sets: number;
    cardio_sets: number;
    volume_g: number;
    reps: number;
    distance_m: number;
    duration_seconds: number;
  };

  type ExerciseAccumulator = {
    exercise_id: string;
    days: number;
    sets: number;
    volume_g: number;
    max_weight_g: number;
    max_1rm_x40g: number;
    reps: number;
    distance_m: number;
    duration_seconds: number;
    last_date: string;
  };

  const muscleAcc = new Map<string, MuscleAccumulator>();
  const dailyAcc: DailyAccumulator[] = [];
  let currentDaily: DailyAccumulator | undefined;
  const exerciseAcc = new Map<string, ExerciseAccumulator>();

  for (const row of metricRows) {
    const meta = exerciseMeta.get(row.exercise_id);

    if (!meta) {
      continue;
    }

    let m = muscleAcc.get(meta.muscle_group);

    if (!m) {
      m = {
        muscle_group: meta.muscle_group,
        sets: 0,
        volume_g: 0,
        duration_seconds: 0,
        distance_m: 0,
        exerciseIds: new Set<string>(),
      };
      muscleAcc.set(meta.muscle_group, m);
    }

    m.sets += row.sets;
    m.volume_g += row.volume_g;
    m.duration_seconds += row.duration_s;
    m.distance_m += row.distance_m;
    m.exerciseIds.add(row.exercise_id);

    if (muscle && meta.muscle_group !== muscle) {
      continue;
    }

    if (!currentDaily || currentDaily.date !== row.local_date) {
      currentDaily = {
        date: row.local_date,
        sets: 0,
        strength_sets: 0,
        cardio_sets: 0,
        volume_g: 0,
        reps: 0,
        distance_m: 0,
        duration_seconds: 0,
      };
      dailyAcc.push(currentDaily);
    }

    currentDaily.sets += row.sets;
    if (meta.tracking_type === 'cardio') {
      currentDaily.cardio_sets += row.sets;
    } else {
      currentDaily.strength_sets += row.sets;
    }

    currentDaily.volume_g += row.volume_g;
    currentDaily.reps += row.reps;
    currentDaily.distance_m += row.distance_m;
    currentDaily.duration_seconds += row.duration_s;

    let ex = exerciseAcc.get(row.exercise_id);

    if (!ex) {
      ex = {
        exercise_id: row.exercise_id,
        days: 1,
        sets: row.sets,
        volume_g: row.volume_g,
        max_weight_g: row.max_weight_g ?? 0,
        max_1rm_x40g: row.max_1rm_x40g,
        reps: row.reps,
        distance_m: row.distance_m,
        duration_seconds: row.duration_s,
        last_date: row.local_date,
      };
      exerciseAcc.set(row.exercise_id, ex);
    } else {
      // metricRows は local_date 昇順のため、直前日付との比較だけで O(1) のユニーク日数カウントができる
      if (ex.last_date !== row.local_date) {
        ex.days += 1;
        ex.last_date = row.local_date;
      }

      ex.sets += row.sets;
      ex.volume_g += row.volume_g;
      if (row.max_weight_g !== null && row.max_weight_g > ex.max_weight_g) {
        ex.max_weight_g = row.max_weight_g;
      }

      if (row.max_1rm_x40g > ex.max_1rm_x40g) {
        ex.max_1rm_x40g = row.max_1rm_x40g;
      }

      ex.reps += row.reps;
      ex.distance_m += row.distance_m;
      ex.duration_seconds += row.duration_s;
    }
  }

  const muscles = [...muscleAcc.values()]
    .map((row) => ({
      muscle_group: row.muscle_group,
      sets: row.sets,
      volume: row.volume_g / GRAMS_PER_KG,
      duration_seconds: row.duration_seconds,
      distance_km: row.distance_m / METERS_PER_KM,
      exercise_count: row.exerciseIds.size,
    }))
    .sort(
      (a, b) =>
        b.sets - a.sets || compareCodeUnits(a.muscle_group, b.muscle_group),
    );

  const daily = dailyAcc.map((row) => ({
    date: row.date,
    sets: row.sets,
    strength_sets: row.strength_sets,
    cardio_sets: row.cardio_sets,
    volume: row.volume_g / GRAMS_PER_KG,
    reps: row.reps,
    distance_km: row.distance_m / METERS_PER_KM,
    duration_seconds: row.duration_seconds,
  }));

  const exerciseHighlights = [...exerciseAcc.values()]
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

/** 種目別分析の詳細算出に必要な、対象種目の全実施日とセットを返す。セッション集計はサービス層へ委ねる。 */
export function readExerciseAnalyticsSource(
  db: DbExecutor,
  exerciseId: string,
): ExerciseAnalyticsSource {
  const revision = new RevisionLedger(db).read().value;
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

  const sets = new SetTableGateway(db).findByLinkIds(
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
