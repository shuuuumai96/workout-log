import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { GRAMS_PER_KG, ONE_RM_DIVISOR } from '../../shared/domain.js';
import { exerciseKind } from '../../shared/exerciseRules.js';
import { NO_WEIGHT_REPS_KEY } from '../../shared/personalBest.js';
import { groupBy } from '../../shared/recordIndex.js';
import { SET_TYPES } from '../../shared/setFields.js';
import type {
  AppState,
  BootstrapData,
  ExercisePreviousData,
  ExerciseRecord,
  HomeDaySummaryData,
  HomeOverviewData,
  RecordDayData,
  WorkoutCalendarData,
} from '../../shared/schemas.js';
import type { LocalDate } from '../domain/values/LocalDate.js';
import type { YearMonth } from '../domain/values/YearMonth.js';
import {
  exercises,
  linkMetrics,
  settings,
  strengthSets,
  templateExercises,
  workoutExercises,
  workoutSessions,
  workoutTemplates,
} from './schema.js';
import { RevisionLedger } from './RevisionLedger.js';
import { SetTableGateway } from './SetTableGateway.js';
import { queryInSqliteChunks, type DbExecutor } from './sqliteBatches.js';
import { SESSION_RECORDED } from './sqlRules.js';

const OVERVIEW_DAYS = 7;
const MAX_RECENT_DAYS = 28;
const RECENT_RECORD_LIMIT = 4;

type DaySummary = HomeDaySummaryData;

/** 初期起動用のマスターデータ（種目・テンプレート・設定）と現在 revision を返す。 */
export function readBootstrap(db: DbExecutor): BootstrapData {
  return {
    revision: new RevisionLedger(db).read().value,
    exercises: db.select().from(exercises).all(),
    workout_templates: db.select().from(workoutTemplates).all(),
    template_exercises: db.select().from(templateExercises).all(),
    settings: Object.fromEntries(
      db
        .select()
        .from(settings)
        .all()
        .map(({ key, value }) => [key, value]),
    ),
  };
}

function hydrateDaySummaries(
  db: DbExecutor,
  sessions: AppState['workouts'],
): Map<string, DaySummary> {
  if (sessions.length === 0) {
    return new Map();
  }

  const sessionIds = sessions.map(({ id }) => id);
  const activeLinks = queryInSqliteChunks(sessionIds, (ids) =>
    db
      .select({
        session_id: linkMetrics.session_id,
        exercise_name: exercises.name,
        input_sets: linkMetrics.input_sets,
        completed_sets: linkMetrics.completed_sets,
      })
      .from(linkMetrics)
      .innerJoin(exercises, eq(exercises.id, linkMetrics.exercise_id))
      .where(
        and(
          inArray(linkMetrics.session_id, ids),
          or(eq(linkMetrics.has_notes, 1), gt(linkMetrics.input_sets, 0)),
        ),
      )
      .orderBy(asc(linkMetrics.order_index))
      .all(),
  );

  const linksBySession = groupBy(activeLinks, (link) => link.session_id);
  const summaries = new Map<string, DaySummary>();

  for (const session of sessions) {
    const sessionLinks = linksBySession.get(session.id) ?? [];

    if (sessionLinks.length === 0 && !session.notes.trim()) {
      continue;
    }

    const names: string[] = [];
    let completed = 0;
    let total = 0;

    for (const link of sessionLinks) {
      names.push(link.exercise_name);
      total += link.input_sets;
      completed += link.completed_sets;
    }

    summaries.set(session.local_date, {
      date: session.local_date,
      names,
      exerciseCount: sessionLinks.length,
      completed,
      total,
      notes: session.notes,
    });
  }

  return summaries;
}

/**
 * ホーム画面の概況を組み立てる。
 * `today` 以降の未来日や空フォームのみのセッションは集計対象から除外する。
 */
export function readHomeOverview(
  db: DbExecutor,
  today: LocalDate,
  month: YearMonth,
): HomeOverviewData {
  const currentMonth = today.toYearMonth();
  const monthStart = month.startDateValue();
  const monthEnd = month.endDateValue();
  const currentMonthStart = currentMonth.startDateValue();
  const currentMonthEnd = currentMonth.endDateValue();
  const recentWindowStart = today.shiftDays(-(MAX_RECENT_DAYS - 1)).value;
  const todayValue = today.value;

  const distinctCompletedDates = db
    .selectDistinct({ local_date: linkMetrics.local_date })
    .from(linkMetrics)
    .where(gt(linkMetrics.completed_sets, 0))
    .as('completed_dates');
  const completedCounts = db
    .select({
      completedDaysCount: sql<number>`COUNT(*)`,
      currentMonthDaysCount: sql<number>`COALESCE(SUM(CASE WHEN ${distinctCompletedDates.local_date} >= ${currentMonthStart} AND ${distinctCompletedDates.local_date} <= ${currentMonthEnd} THEN 1 ELSE 0 END), 0)`,
      displayedMonthDaysCount: sql<number>`COALESCE(SUM(CASE WHEN ${distinctCompletedDates.local_date} >= ${monthStart} AND ${distinctCompletedDates.local_date} <= ${monthEnd} THEN 1 ELSE 0 END), 0)`,
    })
    .from(distinctCompletedDates)
    .get();

  const monthSessions = db
    .select()
    .from(workoutSessions)
    .where(
      and(
        gte(workoutSessions.local_date, monthStart),
        lte(workoutSessions.local_date, monthEnd),
        SESSION_RECORDED,
      ),
    )
    .orderBy(asc(workoutSessions.local_date))
    .all();

  const recentSessions = db
    .select()
    .from(workoutSessions)
    .where(and(lte(workoutSessions.local_date, todayValue), SESSION_RECORDED))
    .orderBy(desc(workoutSessions.local_date))
    .limit(RECENT_RECORD_LIMIT)
    .all();

  const todaySession = month.equals(currentMonth)
    ? monthSessions.find((row) => row.local_date === todayValue)
    : db
        .select()
        .from(workoutSessions)
        .where(
          and(eq(workoutSessions.local_date, todayValue), SESSION_RECORDED),
        )
        .get();

  const uniqueSessions = new Map<string, AppState['workouts'][number]>();

  for (const row of [
    ...monthSessions,
    ...recentSessions,
    ...(todaySession ? [todaySession] : []),
  ]) {
    uniqueSessions.set(row.id, row);
  }

  const summariesByDate = hydrateDaySummaries(db, [...uniqueSessions.values()]);

  const recordedRecentDates = db
    .select({ date: workoutSessions.local_date })
    .from(workoutSessions)
    .where(
      and(
        gte(workoutSessions.local_date, recentWindowStart),
        lte(workoutSessions.local_date, todayValue),
        SESSION_RECORDED,
      ),
    )
    .orderBy(asc(workoutSessions.local_date))
    .all();

  const recentAgg = db
    .select({
      date: linkMetrics.local_date,
      volume_g: sql<number>`SUM(${linkMetrics.non_warmup_completed_volume_g})`,
      duration_seconds: sql<number>`SUM(${linkMetrics.non_warmup_completed_duration_s})`,
    })
    .from(linkMetrics)
    .where(
      and(
        gte(linkMetrics.local_date, recentWindowStart),
        lte(linkMetrics.local_date, todayValue),
      ),
    )
    .groupBy(linkMetrics.local_date)
    .all();

  const aggByDate = new Map(recentAgg.map((row) => [row.date, row]));
  const metricRows = recordedRecentDates.map(({ date }) => {
    const row = aggByDate.get(date);

    return {
      date,
      volume: (row?.volume_g ?? 0) / GRAMS_PER_KG,
      duration_seconds: row?.duration_seconds ?? 0,
    };
  });

  const totalsByDate = new Map(metricRows.map((row) => [row.date, row]));
  const week = Array.from({ length: OVERVIEW_DAYS }, (_, index) => {
    const date = today.shiftDays(index - OVERVIEW_DAYS + 1).value;
    const metric = totalsByDate.get(date);

    return {
      date,
      volume: metric?.volume ?? 0,
      duration_seconds: metric?.duration_seconds ?? 0,
    };
  });

  // 種目数（数十件）から link_metrics_exercise_completed_date カバリングインデックスを
  // 1行ずつシークし、全履歴の JOIN + TEMP B-TREE GROUP BY を避けて O(種目数 × log N) に抑える。
  const muscleLastUsedRows = db
    .select({
      muscle_group: exercises.muscle_group,
      last_date: sql<string | null>`MAX((
        SELECT ${linkMetrics.local_date}
        FROM ${linkMetrics}
        WHERE ${linkMetrics.exercise_id} = ${exercises.id}
          AND ${linkMetrics.completed_sets} > 0
          AND ${linkMetrics.local_date} <= ${todayValue}
        ORDER BY ${linkMetrics.local_date} DESC
        LIMIT 1
      ))`,
    })
    .from(exercises)
    .groupBy(exercises.muscle_group)
    .all();

  const muscleLastUsed: Record<string, string> = {};

  for (const row of muscleLastUsedRows) {
    if (row.last_date) {
      muscleLastUsed[row.muscle_group] = row.last_date;
    }
  }

  return {
    revision: new RevisionLedger(db).read().value,
    completedDaysCount: completedCounts?.completedDaysCount ?? 0,
    currentMonthDaysCount: completedCounts?.currentMonthDaysCount ?? 0,
    displayedMonthDaysCount: completedCounts?.displayedMonthDaysCount ?? 0,
    monthSummaries: monthSessions
      .map((row) => summariesByDate.get(row.local_date))
      .filter((row): row is DaySummary => row !== undefined),
    recent: recentSessions
      .map((row) => summariesByDate.get(row.local_date))
      .filter((row): row is DaySummary => row !== undefined),
    today: summariesByDate.get(todayValue) ?? null,
    volume: totalsByDate.get(todayValue)?.volume ?? 0,
    cardioSeconds: totalsByDate.get(todayValue)?.duration_seconds ?? 0,
    week,
    totals: metricRows,
    muscleLastUsed,
  };
}

/**
 * 指定日 `date` より前の直近実施日・前回セット・過去最高重量を種目ごとに取得する。
 * `previousMaximum` は通常重量（`weighted`）種目のみ算出し、自重・アシスト・有酸素は `null` とする。
 */
export function readExercisesPreviousContext(
  db: DbExecutor,
  date: LocalDate,
  exerciseIds: readonly string[],
): ExercisePreviousData[] {
  if (exerciseIds.length === 0) {
    return [];
  }

  const catalogRows = queryInSqliteChunks(exerciseIds, (ids) =>
    db.select().from(exercises).where(inArray(exercises.id, ids)).all(),
  );
  const exercisesById = new Map<string, ExerciseRecord>(
    catalogRows.map((row) => [row.id, row]),
  );

  const prevSummaryRows = queryInSqliteChunks(exerciseIds, (ids) =>
    db
      .select({
        exercise_id: linkMetrics.exercise_id,
        local_date: sql<string>`MAX(${linkMetrics.local_date})`,
        max_weight_g: sql<
          number | null
        >`MAX(${linkMetrics.non_warmup_completed_max_g})`,
        max_1rm_x40g: sql<number>`MAX(${linkMetrics.non_warmup_completed_1rm_x40g})`,
      })
      .from(linkMetrics)
      .where(
        and(
          inArray(linkMetrics.exercise_id, ids),
          lt(linkMetrics.local_date, date.value),
        ),
      )
      .groupBy(linkMetrics.exercise_id)
      .all(),
  );
  const previousDateByExercise = new Map<string, string>();
  const maxByExercise = new Map<string, number>();
  const max1rmByExercise = new Map<string, number>();

  for (const row of prevSummaryRows) {
    previousDateByExercise.set(row.exercise_id, row.local_date);
    const exercise = exercisesById.get(row.exercise_id);

    if (exercise && exerciseKind(exercise) === 'weighted') {
      if (row.max_weight_g != null) {
        maxByExercise.set(row.exercise_id, row.max_weight_g / GRAMS_PER_KG);
      }

      if (row.max_1rm_x40g > 0) {
        max1rmByExercise.set(
          row.exercise_id,
          row.max_1rm_x40g / (GRAMS_PER_KG * ONE_RM_DIVISOR),
        );
      }
    }
  }

  const repsEligibleExerciseIds = exerciseIds.filter((id) => {
    const exercise = exercisesById.get(id);

    if (!exercise) {
      return false;
    }

    const kind = exerciseKind(exercise);

    return kind === 'weighted' || kind === 'bodyweight';
  });
  const repsByWeightRows = queryInSqliteChunks(repsEligibleExerciseIds, (ids) =>
    db
      .select({
        exercise_id: workoutExercises.exercise_id,
        weight_g: strengthSets.weight_g,
        max_reps: sql<number>`MAX(${strengthSets.reps})`,
      })
      .from(strengthSets)
      .innerJoin(
        workoutExercises,
        eq(workoutExercises.id, strengthSets.workout_exercise_id),
      )
      .innerJoin(
        workoutSessions,
        eq(workoutSessions.id, workoutExercises.session_id),
      )
      .where(
        and(
          inArray(workoutExercises.exercise_id, ids),
          lt(workoutSessions.local_date, date.value),
          eq(strengthSets.is_completed, true),
          sql`${strengthSets.set_type} != ${SET_TYPES.WARMUP}`,
          gt(strengthSets.reps, 0),
        ),
      )
      .groupBy(workoutExercises.exercise_id, strengthSets.weight_g)
      .all(),
  );
  const maxRepsByWeightByExercise = new Map<string, Record<string, number>>();

  for (const row of repsByWeightRows) {
    if (row.max_reps <= 0) {
      continue;
    }

    const bucket = maxRepsByWeightByExercise.get(row.exercise_id) ?? {};

    bucket[row.weight_g === null ? NO_WEIGHT_REPS_KEY : String(row.weight_g)] =
      row.max_reps;
    maxRepsByWeightByExercise.set(row.exercise_id, bucket);
  }

  const prevDates = [...new Set(previousDateByExercise.values())];
  const prevSessions = queryInSqliteChunks(prevDates, (dates) =>
    db
      .select({
        id: workoutSessions.id,
        local_date: workoutSessions.local_date,
      })
      .from(workoutSessions)
      .where(inArray(workoutSessions.local_date, dates))
      .all(),
  );
  const sessionDateById = new Map(
    prevSessions.map((row) => [row.id, row.local_date]),
  );
  const prevSessionIds = prevSessions.map((row) => row.id);
  const candidateLinks = queryInSqliteChunks(prevSessionIds, (sessionIds) =>
    db
      .select()
      .from(workoutExercises)
      .where(
        and(
          inArray(workoutExercises.session_id, sessionIds),
          inArray(workoutExercises.exercise_id, [...exerciseIds]),
        ),
      )
      .orderBy(asc(workoutExercises.order_index))
      .all(),
  );

  const linksByExercise = new Map<string, AppState['workout_exercises']>();
  const matchedLinkIds: string[] = [];

  for (const link of candidateLinks) {
    const expectedDate = previousDateByExercise.get(link.exercise_id);

    if (expectedDate && sessionDateById.get(link.session_id) === expectedDate) {
      const list = linksByExercise.get(link.exercise_id) ?? [];

      list.push(link);
      linksByExercise.set(link.exercise_id, list);
      matchedLinkIds.push(link.id);
    }
  }

  const allSets = new SetTableGateway(db).findByLinkIds(matchedLinkIds);
  const setsByLink = groupBy(allSets, (set) => set.workout_exercise_id);

  return exerciseIds.map((exerciseId) => {
    const links = linksByExercise.get(exerciseId) ?? [];
    const sets = links
      .flatMap((link) => setsByLink.get(link.id) ?? [])
      .sort((a, b) => a.set_index - b.set_index);

    return {
      exercise_id: exerciseId,
      previousDate: previousDateByExercise.get(exerciseId) ?? null,
      links,
      sets,
      previousMaximum: maxByExercise.get(exerciseId) ?? null,
      previousMaxEstimated1rm: max1rmByExercise.get(exerciseId) ?? null,
      previousMaxRepsByWeight: maxRepsByWeightByExercise.get(exerciseId) ?? {},
    };
  });
}

/** 記録画面の1日分データに加え、前回値コンテキストと種目選択用の最終実施日をまとめて返す。 */
export function readRecordDay(db: DbExecutor, date: LocalDate): RecordDayData {
  const dateValue = date.value;
  const workout =
    db
      .select()
      .from(workoutSessions)
      .where(eq(workoutSessions.local_date, dateValue))
      .get() ?? null;

  const links = workout
    ? db
        .select()
        .from(workoutExercises)
        .where(eq(workoutExercises.session_id, workout.id))
        .orderBy(asc(workoutExercises.order_index))
        .all()
    : [];

  const sets = new SetTableGateway(db)
    .findByLinkIds(links.map(({ id }) => id))
    .sort((a, b) => a.set_index - b.set_index);

  const distinctExerciseIds = [
    ...new Set(links.map((link) => link.exercise_id)),
  ];
  const previous = readExercisesPreviousContext(db, date, distinctExerciseIds);

  // 種目数（数十件）から link_metrics_exercise_completed_date 部分カバリングインデックスを
  // 1行ずつシークし、全履歴 link_metrics のスキャン＋GROUP BY を避けて O(種目数 × log N) に抑える。
  const lastUsedRows = db
    .select({
      exercise_id: exercises.id,
      local_date: sql<string | null>`(
        SELECT ${linkMetrics.local_date}
        FROM ${linkMetrics}
        WHERE ${linkMetrics.exercise_id} = ${exercises.id}
          AND ${linkMetrics.completed_sets} > 0
          AND ${linkMetrics.local_date} <= ${dateValue}
        ORDER BY ${linkMetrics.local_date} DESC
        LIMIT 1
      )`,
    })
    .from(exercises)
    .all();
  const lastUsedMap: Record<string, string> = {};

  for (const row of lastUsedRows) {
    if (row.local_date) {
      lastUsedMap[row.exercise_id] = row.local_date;
    }
  }

  return {
    revision: new RevisionLedger(db).read().value,
    date: dateValue,
    workout,
    workout_exercises: links,
    sets,
    previous,
    lastUsed: lastUsedMap,
  };
}

/**
 * 記録日変更カレンダー用に全記録日一覧と対象月のセッション要約を返す。
 * `recordedDates` は月をまたいでも既存記録ドットを描画できるよう全期間の日付を含める。
 */
export function readWorkoutCalendar(
  db: DbExecutor,
  month: YearMonth,
): WorkoutCalendarData {
  const monthStart = month.startDateValue();
  const monthEnd = month.endDateValue();
  const allDates = db
    .select({ local_date: workoutSessions.local_date })
    .from(workoutSessions)
    .orderBy(desc(workoutSessions.local_date))
    .all()
    .map(({ local_date }) => local_date);

  const days = db
    .select({
      date: workoutSessions.local_date,
      workout_id: workoutSessions.id,
      exerciseCount: sql<number>`COUNT(${linkMetrics.workout_exercise_id})`,
      setCount: sql<number>`COALESCE(SUM(${linkMetrics.total_sets}), 0)`,
    })
    .from(workoutSessions)
    .leftJoin(linkMetrics, eq(linkMetrics.session_id, workoutSessions.id))
    .where(
      and(
        gte(workoutSessions.local_date, monthStart),
        lte(workoutSessions.local_date, monthEnd),
      ),
    )
    .groupBy(workoutSessions.local_date)
    .orderBy(asc(workoutSessions.local_date))
    .all();

  return {
    month: month.value,
    recordedDates: allDates,
    days,
  };
}
