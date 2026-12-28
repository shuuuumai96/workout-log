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
import { GRAMS_PER_KG, OPEN_DATE_END, shiftDate } from '../../shared/domain.js';
import { exerciseKind } from '../../shared/exerciseRules.js';
import { groupBy } from '../../shared/recordIndex.js';
import type {
  AppState,
  BootstrapData,
  ExercisePreviousData,
  ExerciseRecord,
  HomeDaySummaryData,
  HomeOverviewData,
  MutationInspectPayload,
  RecordDayData,
  WorkoutCalendarData,
} from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import {
  exercises,
  linkMetrics,
  settings,
  templateExercises,
  workoutExercises,
  workoutSessions,
  workoutTemplates,
} from './schema.js';
import {
  SESSION_RECORDED,
  chunked,
  readRevision,
  readSetsByIds,
  readSetsByLinkIds,
  type DbExecutor,
} from './shared.js';

const OVERVIEW_DAYS = 7;
const MAX_RECENT_DAYS = 28;
const RECENT_RECORD_LIMIT = 4;

type DaySummary = HomeDaySummaryData;

/** 初期起動用のマスターデータ（種目・テンプレート・設定）と現在 revision を返す。 */
export function readBootstrap(db: DbExecutor): BootstrapData {
  return {
    revision: readRevision(db),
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
  const activeLinks = chunked(sessionIds, (ids) =>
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
  today: string,
  month: string,
): HomeOverviewData {
  const currentMonth = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;
  const currentMonthStart = `${currentMonth}-01`;
  const currentMonthEnd = `${currentMonth}-31`;
  const recentWindowStart = shiftDate(today, -(MAX_RECENT_DAYS - 1));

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
    .where(SESSION_RECORDED)
    .orderBy(desc(workoutSessions.local_date))
    .limit(RECENT_RECORD_LIMIT)
    .all();

  const todaySession =
    month === currentMonth
      ? monthSessions.find((row) => row.local_date === today)
      : db
          .select()
          .from(workoutSessions)
          .where(and(eq(workoutSessions.local_date, today), SESSION_RECORDED))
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
        lte(workoutSessions.local_date, today),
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
        lte(linkMetrics.local_date, today),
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
    const date = shiftDate(today, index - OVERVIEW_DAYS + 1);
    const metric = totalsByDate.get(date);

    return {
      date,
      volume: metric?.volume ?? 0,
      duration_seconds: metric?.duration_seconds ?? 0,
    };
  });

  return {
    revision: readRevision(db),
    completedDaysCount: completedCounts?.completedDaysCount ?? 0,
    currentMonthDaysCount: completedCounts?.currentMonthDaysCount ?? 0,
    displayedMonthDaysCount: completedCounts?.displayedMonthDaysCount ?? 0,
    monthSummaries: monthSessions
      .map((row) => summariesByDate.get(row.local_date))
      .filter((row): row is DaySummary => row !== undefined),
    recent: recentSessions
      .map((row) => summariesByDate.get(row.local_date))
      .filter((row): row is DaySummary => row !== undefined),
    today: summariesByDate.get(today) ?? null,
    volume: totalsByDate.get(today)?.volume ?? 0,
    cardioSeconds: totalsByDate.get(today)?.duration_seconds ?? 0,
    week,
    totals: metricRows,
  };
}

/**
 * 指定日 `date` より前の直近実施日・前回セット・過去最高重量を種目ごとに取得する。
 * `previousMaximum` は通常重量（`weighted`）種目のみ算出し、自重・アシスト・有酸素は `null` とする。
 */
export function readExercisesPreviousContext(
  db: DbExecutor,
  date: string,
  exerciseIds: readonly string[],
): ExercisePreviousData[] {
  if (exerciseIds.length === 0) {
    return [];
  }

  const catalogRows = chunked(exerciseIds, (ids) =>
    db.select().from(exercises).where(inArray(exercises.id, ids)).all(),
  );
  const exercisesById = new Map<string, ExerciseRecord>(
    catalogRows.map((row) => [row.id, row]),
  );

  const prevSummaryRows = chunked(exerciseIds, (ids) =>
    db
      .select({
        exercise_id: linkMetrics.exercise_id,
        local_date: sql<string>`MAX(${linkMetrics.local_date})`,
        max_weight_g: sql<
          number | null
        >`MAX(${linkMetrics.non_warmup_completed_max_g})`,
      })
      .from(linkMetrics)
      .where(
        and(
          inArray(linkMetrics.exercise_id, ids),
          lt(linkMetrics.local_date, date),
        ),
      )
      .groupBy(linkMetrics.exercise_id)
      .all(),
  );
  const previousDateByExercise = new Map<string, string>();
  const maxByExercise = new Map<string, number>();

  for (const row of prevSummaryRows) {
    previousDateByExercise.set(row.exercise_id, row.local_date);
    const exercise = exercisesById.get(row.exercise_id);

    if (
      row.max_weight_g != null &&
      exercise &&
      exerciseKind(exercise) === 'weighted'
    ) {
      maxByExercise.set(row.exercise_id, row.max_weight_g / GRAMS_PER_KG);
    }
  }

  const prevDates = [...new Set(previousDateByExercise.values())];
  const prevSessions = chunked(prevDates, (dates) =>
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
  const candidateLinks = chunked(prevSessionIds, (sessionIds) =>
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

  const allSets = readSetsByLinkIds(db, matchedLinkIds);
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
    };
  });
}

/** 記録画面の1日分データに加え、前回値コンテキストと種目選択用の最終実施日をまとめて返す。 */
export function readRecordDay(db: DbExecutor, date: string): RecordDayData {
  const workout =
    db
      .select()
      .from(workoutSessions)
      .where(eq(workoutSessions.local_date, date))
      .get() ?? null;

  const links = workout
    ? db
        .select()
        .from(workoutExercises)
        .where(eq(workoutExercises.session_id, workout.id))
        .orderBy(asc(workoutExercises.order_index))
        .all()
    : [];

  const sets = readSetsByLinkIds(
    db,
    links.map(({ id }) => id),
  ).sort((a, b) => a.set_index - b.set_index);

  const distinctExerciseIds = [
    ...new Set(links.map((link) => link.exercise_id)),
  ];
  const previous = readExercisesPreviousContext(db, date, distinctExerciseIds);

  // 部分カバリングインデックス(WHERE completed_sets > 0)を確実に使うためリテラル条件を指定する
  const lastUsedRows = db
    .select({
      exercise_id: linkMetrics.exercise_id,
      local_date: sql<string>`MAX(${linkMetrics.local_date})`,
    })
    .from(linkMetrics)
    .where(
      and(
        sql`${linkMetrics.completed_sets} > 0`,
        lte(linkMetrics.local_date, date),
      ),
    )
    .groupBy(linkMetrics.exercise_id)
    .all();
  const lastUsedMap: Record<string, string> = {};

  for (const row of lastUsedRows) {
    lastUsedMap[row.exercise_id] = row.local_date;
  }

  return {
    revision: readRevision(db),
    date,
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
  month: string,
): WorkoutCalendarData {
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;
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
    month,
    recordedDates: allDates,
    days,
  };
}

export function readPeriodSlice(
  db: DbExecutor,
  start = '',
  end = OPEN_DATE_END,
): AppState {
  const workouts = db
    .select()
    .from(workoutSessions)
    .where(
      and(
        gte(workoutSessions.local_date, start),
        lte(workoutSessions.local_date, end),
      ),
    )
    .orderBy(asc(workoutSessions.local_date))
    .all();

  if (workouts.length === 0) {
    return emptyState();
  }

  const links = chunked(
    workouts.map((row) => row.id),
    (ids) =>
      db
        .select()
        .from(workoutExercises)
        .where(inArray(workoutExercises.session_id, ids))
        .all(),
  );
  const sets = readSetsByLinkIds(
    db,
    links.map((row) => row.id),
  );
  const exerciseRows = chunked(
    [...new Set(links.map((row) => row.exercise_id))],
    (ids) =>
      db.select().from(exercises).where(inArray(exercises.id, ids)).all(),
  );

  return {
    ...emptyState(),
    exercises: exerciseRows,
    workouts,
    workout_exercises: links,
    sets,
  };
}

/** 競合発生時に、衝突した ID 群と対象日付の最新スナップショットだけをクライアントへ返す。 */
export function inspectMutationScope(
  db: DbExecutor,
  scope: MutationInspectPayload,
): { revision: number; current: AppState } {
  const workoutsById = chunked(scope.workouts, (ids) =>
    db
      .select()
      .from(workoutSessions)
      .where(inArray(workoutSessions.id, ids))
      .all(),
  );
  const workoutsByDate = chunked(scope.dates, (dates) =>
    db
      .select()
      .from(workoutSessions)
      .where(inArray(workoutSessions.local_date, dates))
      .all(),
  );
  const workoutMap = new Map(
    [...workoutsById, ...workoutsByDate].map((row) => [row.id, row]),
  );
  const workouts = [...workoutMap.values()];

  const linksById = chunked(scope.workout_exercises, (ids) =>
    db
      .select()
      .from(workoutExercises)
      .where(inArray(workoutExercises.id, ids))
      .all(),
  );
  const linksBySession = chunked(
    workouts.map((row) => row.id),
    (ids) =>
      db
        .select()
        .from(workoutExercises)
        .where(inArray(workoutExercises.session_id, ids))
        .all(),
  );
  const linkMap = new Map(
    [...linksById, ...linksBySession].map((row) => [row.id, row]),
  );
  const links = [...linkMap.values()];

  const setsById = readSetsByIds(db, scope.sets).all;
  const setsByLink = readSetsByLinkIds(
    db,
    links.map((row) => row.id),
  );
  const setMap = new Map(
    [...setsById, ...setsByLink].map((row) => [row.id, row]),
  );
  const sets = [...setMap.values()];

  const neededExerciseIds = [
    ...new Set([...scope.exercises, ...links.map((row) => row.exercise_id)]),
  ];
  const exerciseRows = chunked(neededExerciseIds, (ids) =>
    db.select().from(exercises).where(inArray(exercises.id, ids)).all(),
  );

  const templateRows = chunked(scope.workout_templates, (ids) =>
    db
      .select()
      .from(workoutTemplates)
      .where(inArray(workoutTemplates.id, ids))
      .all(),
  );
  const templateExerciseRows = chunked(scope.template_exercises, (ids) =>
    db
      .select()
      .from(templateExercises)
      .where(inArray(templateExercises.id, ids))
      .all(),
  );
  const settingRows = chunked(scope.settings, (keys) =>
    db.select().from(settings).where(inArray(settings.key, keys)).all(),
  );

  return {
    revision: readRevision(db),
    current: {
      exercises: exerciseRows,
      workouts,
      workout_exercises: links,
      sets,
      workout_templates: templateRows,
      template_exercises: templateExerciseRows,
      settings: Object.fromEntries(
        settingRows.map(({ key, value }) => [key, value]),
      ),
    },
  };
}
