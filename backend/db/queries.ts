import type { Database } from 'bun:sqlite';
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
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { buildExerciseAnalyticsSessions } from '../../shared/analytics.js';
import {
  GRAMS_PER_KG,
  METERS_PER_KM,
  OPEN_DATE_END,
  shiftDate,
} from '../../shared/domain.js';
import { exerciseKind } from '../../shared/exerciseRules.js';
import { groupBy } from '../../shared/recordIndex.js';
import { emptyState } from '../../shared/state.js';
import type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  AppState,
  BootstrapData,
  ExercisePreviousData,
  ExerciseRecord,
  HistoryPageData,
  HomeDaySummaryData,
  HomeOverviewData,
  MutationInspectPayload,
  RecordDayData,
  SetData,
  WorkoutCalendarData,
} from '../../shared/schemas.js';
import { SET_TYPES } from '../../shared/setFields.js';
import { fromStoredSet } from './codecs.js';
import { SET_HAS_INPUT_SQL } from './migrations.js';
import * as schema from './schema.js';
import {
  cardioSets,
  exercises,
  linkMetrics,
  meta,
  settings,
  strengthSets,
  templateExercises,
  workoutExercises,
  workoutSessions,
  workoutTemplates,
  type StoredSetRow,
} from './schema.js';

export type DbExecutor = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

const CHUNK_SIZE = 500;
const OVERVIEW_DAYS = 7;
const MAX_RECENT_DAYS = 28;
const RECENT_RECORD_LIMIT = 4;
const DEFAULT_HISTORY_LIMIT = 40;
const ONE_RM_DIVISOR = 40;
const ONE_RM_SCALE = GRAMS_PER_KG * ONE_RM_DIVISOR;

type DaySummary = HomeDaySummaryData;

const SET_HAS_INPUT = sql.raw(SET_HAS_INPUT_SQL);

const SESSION_RECORDED = sql`(
  (TRIM(${workoutSessions.notes}) != '') = 1
  OR EXISTS (
    SELECT 1 FROM link_metrics lm
    WHERE lm.session_id = ${workoutSessions.id}
      AND (lm.has_notes = 1 OR lm.input_sets > 0)
  )
)`;

function linkMetricsFilter(allSets: boolean, wantCompleted: number) {
  if (allSets) {
    return or(eq(linkMetrics.has_notes, 1), gt(linkMetrics.input_sets, 0))!;
  }

  return wantCompleted === 1
    ? gt(linkMetrics.completed_sets, 0)
    : gt(linkMetrics.incomplete_input_sets, 0);
}

function linkMetricsSqlFilter(allSets: boolean, wantCompleted: number) {
  if (allSets) {
    return '(has_notes = 1 OR input_sets > 0)';
  }

  return wantCompleted === 1
    ? 'completed_sets > 0'
    : 'incomplete_input_sets > 0';
}

export function chunked<T, R>(
  items: readonly T[],
  queryChunk: (slice: T[]) => R[],
): R[] {
  if (items.length === 0) {
    return [];
  }

  if (items.length <= CHUNK_SIZE) {
    return queryChunk([...items]);
  }

  const results: R[] = [];

  for (let offset = 0; offset < items.length; offset += CHUNK_SIZE) {
    results.push(...queryChunk(items.slice(offset, offset + CHUNK_SIZE)));
  }

  return results;
}

export function readRevision(db: DbExecutor): number {
  const row = db
    .select({ value: meta.value })
    .from(meta)
    .where(eq(meta.key, 'revision'))
    .get();

  return Number(row?.value ?? 0);
}

export function readSetsByLinkIds(
  db: DbExecutor,
  linkIds: readonly string[],
): SetData[] {
  return readStoredSetsByLinkIds(db, linkIds).all;
}

export function readStoredSetsByLinkIds(
  db: DbExecutor,
  linkIds: readonly string[],
): { strength: StoredSetRow[]; cardio: StoredSetRow[]; all: SetData[] } {
  const strength = chunked(linkIds, (ids) =>
    db
      .select()
      .from(strengthSets)
      .where(inArray(strengthSets.workout_exercise_id, ids))
      .all(),
  );
  const cardio = chunked(linkIds, (ids) =>
    db
      .select()
      .from(cardioSets)
      .where(inArray(cardioSets.workout_exercise_id, ids))
      .all(),
  );

  return {
    strength,
    cardio,
    all: [...strength, ...cardio].map(fromStoredSet),
  };
}

export function readSetsByIds(
  db: DbExecutor,
  setIds: readonly string[],
): { strength: StoredSetRow[]; cardio: StoredSetRow[]; all: SetData[] } {
  const strength = chunked(setIds, (ids) =>
    db.select().from(strengthSets).where(inArray(strengthSets.id, ids)).all(),
  );
  const cardio = chunked(setIds, (ids) =>
    db.select().from(cardioSets).where(inArray(cardioSets.id, ids)).all(),
  );

  return {
    strength,
    cardio,
    all: [...strength, ...cardio].map(fromStoredSet),
  };
}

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

export function readRecordDay(
  db: DbExecutor,
  sqlite: Database,
  date: string,
): RecordDayData {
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

  // 未使用種目があってもテーブル本体を走査せず、部分カバリングインデックスのみで種目別最終実施日を集計する
  const lastUsedRows = sqlite
    .query<{ exercise_id: string; local_date: string }, [string]>(
      `SELECT exercise_id, MAX(local_date) AS local_date
      FROM link_metrics
      WHERE completed_sets > 0 AND local_date <= ?
      GROUP BY exercise_id`,
    )
    .all(date);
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

export type HistoryQueryOptions = {
  start?: string;
  end?: string;
  exercise_id?: string;
  muscle?: string;
  completion?: string;
  cursor?: string;
  until_date?: string;
  limit?: number;
};

function queryMatchingHistoryDates(
  db: DbExecutor,
  rangeStart: string,
  rangeEnd: string,
  exerciseId: string,
  muscle: string,
  allSets: boolean,
  wantCompleted: number,
): string[] {
  const lmFilter = linkMetricsFilter(allSets, wantCompleted);

  if (exerciseId) {
    if (muscle) {
      const matched = db
        .select({ id: exercises.id })
        .from(exercises)
        .where(
          and(eq(exercises.id, exerciseId), eq(exercises.muscle_group, muscle)),
        )
        .get();

      if (!matched) {
        return [];
      }
    }

    return db
      .selectDistinct({ local_date: linkMetrics.local_date })
      .from(linkMetrics)
      .where(
        and(
          eq(linkMetrics.exercise_id, exerciseId),
          gte(linkMetrics.local_date, rangeStart),
          lte(linkMetrics.local_date, rangeEnd),
          lmFilter,
        ),
      )
      .orderBy(desc(linkMetrics.local_date))
      .all()
      .map((row) => row.local_date);
  }

  if (muscle) {
    const muscleExerciseIds = db
      .select({ id: exercises.id })
      .from(exercises)
      .where(eq(exercises.muscle_group, muscle))
      .all()
      .map((row) => row.id);

    if (muscleExerciseIds.length === 0) {
      return [];
    }

    return db
      .selectDistinct({ local_date: linkMetrics.local_date })
      .from(linkMetrics)
      .where(
        and(
          inArray(linkMetrics.exercise_id, muscleExerciseIds),
          gte(linkMetrics.local_date, rangeStart),
          lte(linkMetrics.local_date, rangeEnd),
          lmFilter,
        ),
      )
      .orderBy(desc(linkMetrics.local_date))
      .all()
      .map((row) => row.local_date);
  }

  if (allSets) {
    return db
      .select({ local_date: workoutSessions.local_date })
      .from(workoutSessions)
      .where(
        and(
          gte(workoutSessions.local_date, rangeStart),
          lte(workoutSessions.local_date, rangeEnd),
          SESSION_RECORDED,
        ),
      )
      .orderBy(desc(workoutSessions.local_date))
      .all()
      .map((row) => row.local_date);
  }

  return db
    .selectDistinct({ local_date: linkMetrics.local_date })
    .from(linkMetrics)
    .where(
      and(
        gte(linkMetrics.local_date, rangeStart),
        lte(linkMetrics.local_date, rangeEnd),
        lmFilter,
      ),
    )
    .orderBy(desc(linkMetrics.local_date))
    .all()
    .map((row) => row.local_date);
}

export function readHistoryPage(
  db: DbExecutor,
  sqlite: Database,
  options: HistoryQueryOptions = {},
): HistoryPageData {
  const rangeStart = options.start || '';
  const rangeEnd = options.end || OPEN_DATE_END;
  const exerciseId = options.exercise_id || '';
  const muscle = options.muscle || '';
  const completion = options.completion || 'all';
  const limit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_HISTORY_LIMIT, 200),
  );
  const allSets = completion === 'all';
  const wantCompleted = Number(completion === 'completed');

  const unfiltered =
    !rangeStart &&
    rangeEnd === OPEN_DATE_END &&
    !exerciseId &&
    !muscle &&
    allSets;

  const dates = queryMatchingHistoryDates(
    db,
    rangeStart,
    rangeEnd,
    exerciseId,
    muscle,
    allSets,
    wantCompleted,
  );
  const totalRecordedDays = unfiltered
    ? dates.length
    : (db
        .select({ count: sql<number>`COUNT(*)` })
        .from(workoutSessions)
        .where(SESSION_RECORDED)
        .get()?.count ?? 0);
  const afterCursor = options.cursor
    ? dates.filter((date) => date < options.cursor!)
    : dates;

  let pageLength = limit;

  if (options.until_date) {
    const targetIndex = afterCursor.findIndex(
      (date) => date <= options.until_date!,
    );

    if (targetIndex >= pageLength) {
      pageLength = targetIndex + DEFAULT_HISTORY_LIMIT;
    }
  }

  const pageDates = afterCursor.slice(0, pageLength);
  const nextCursor =
    afterCursor.length > pageDates.length ? (pageDates.at(-1) ?? null) : null;

  if (pageDates.length === 0) {
    return {
      revision: readRevision(db),
      totalRecordedDays,
      dates,
      nextCursor: null,
      workouts: [],
      workout_exercises: [],
      sets: [],
      previousByLink: {},
    };
  }

  const workouts = chunked(pageDates, (slice) =>
    db
      .select()
      .from(workoutSessions)
      .where(inArray(workoutSessions.local_date, slice))
      .all(),
  ).sort((a, b) => b.local_date.localeCompare(a.local_date));

  const sessionIds = workouts.map((row) => row.id);
  const rawLinks = chunked(sessionIds, (ids) =>
    db
      .select()
      .from(workoutExercises)
      .where(inArray(workoutExercises.session_id, ids))
      .orderBy(asc(workoutExercises.order_index))
      .all(),
  );

  const linkExerciseIds = [
    ...new Set(rawLinks.map((link) => link.exercise_id)),
  ];
  const linkExercises = chunked(linkExerciseIds, (ids) =>
    db.select().from(exercises).where(inArray(exercises.id, ids)).all(),
  );
  const exercisesById = new Map(linkExercises.map((row) => [row.id, row]));

  const candidateLinks = rawLinks.filter(
    (link) =>
      (!exerciseId || link.exercise_id === exerciseId) &&
      (!muscle || exercisesById.get(link.exercise_id)?.muscle_group === muscle),
  );

  const candidateLinkIds = candidateLinks.map((link) => link.id);
  const rawSets = [
    ...chunked(candidateLinkIds, (ids) =>
      db
        .select()
        .from(strengthSets)
        .where(
          and(inArray(strengthSets.workout_exercise_id, ids), SET_HAS_INPUT),
        )
        .all()
        .map(fromStoredSet),
    ),
    ...chunked(candidateLinkIds, (ids) =>
      db
        .select()
        .from(cardioSets)
        .where(and(inArray(cardioSets.workout_exercise_id, ids), SET_HAS_INPUT))
        .all()
        .map(fromStoredSet),
    ),
  ];

  const setsByLink = groupBy(rawSets, (set) => set.workout_exercise_id);
  const visibleLinks: AppState['workout_exercises'] = [];
  const visibleSets: SetData[] = [];

  for (const link of candidateLinks) {
    const linkSets = setsByLink.get(link.id) ?? [];

    if (!link.notes.trim() && linkSets.length === 0) {
      continue;
    }

    const matched = allSets
      ? linkSets
      : linkSets.filter((set) => Number(set.is_completed) === wantCompleted);

    if (link.notes.trim() || matched.length > 0) {
      visibleLinks.push(link);
      visibleSets.push(...matched.sort((a, b) => a.set_index - b.set_index));
    }
  }

  // 1) ページ内で完結する前回リンクをO(N)で解決し、2) ページ最古回だけ降順カーソル早期終了で取得する
  const previousByLink: Record<string, { linkId: string; date: string }> = {};
  const visibleBySession = groupBy(visibleLinks, (link) => link.session_id);
  const lastInPageByExercise = new Map<
    string,
    { linkId: string; date: string }
  >();
  const unresolvedLinksByExercise = new Map<
    string,
    { boundDate: string; linkIds: string[] }
  >();

  for (let index = workouts.length - 1; index >= 0; index--) {
    const workout = workouts[index];
    const dayLinks = visibleBySession.get(workout.id);

    if (!dayLinks || dayLinks.length === 0) {
      continue;
    }

    for (const link of dayLinks) {
      const prev = lastInPageByExercise.get(link.exercise_id);

      if (prev) {
        previousByLink[link.id] = prev;
      } else {
        const entry = unresolvedLinksByExercise.get(link.exercise_id);

        if (entry) {
          entry.linkIds.push(link.id);
        } else {
          unresolvedLinksByExercise.set(link.exercise_id, {
            boundDate: workout.local_date,
            linkIds: [link.id],
          });
        }
      }
    }

    for (let linkIndex = dayLinks.length - 1; linkIndex >= 0; linkIndex--) {
      const link = dayLinks[linkIndex];

      lastInPageByExercise.set(link.exercise_id, {
        linkId: link.id,
        date: workout.local_date,
      });
    }
  }

  if (unresolvedLinksByExercise.size === 1) {
    const [[singleExId, { boundDate, linkIds }]] = [
      ...unresolvedLinksByExercise.entries(),
    ];
    const hit = db
      .select({
        linkId: linkMetrics.workout_exercise_id,
        date: linkMetrics.local_date,
      })
      .from(linkMetrics)
      .where(
        and(
          eq(linkMetrics.exercise_id, singleExId),
          gte(linkMetrics.local_date, rangeStart),
          lt(linkMetrics.local_date, boundDate),
          linkMetricsFilter(allSets, wantCompleted),
        ),
      )
      .orderBy(desc(linkMetrics.local_date), asc(linkMetrics.order_index))
      .limit(1)
      .get();

    if (hit) {
      for (const linkId of linkIds) {
        previousByLink[linkId] = hit;
      }
    }
  } else if (unresolvedLinksByExercise.size > 1) {
    let maxBoundDate = '';

    for (const { boundDate } of unresolvedLinksByExercise.values()) {
      if (boundDate > maxBoundDate) {
        maxBoundDate = boundDate;
      }
    }

    const remaining = new Map<string, string>();

    for (const [exId, { boundDate }] of unresolvedLinksByExercise) {
      remaining.set(exId, boundDate);
    }

    // PKの逆順スキャンで一時B-Treeを避け、同一日内の最小order_indexを日単位で確定する
    const cursor = sqlite.query<
      { linkId: string; exercise_id: string; date: string },
      [string, string]
    >(
      `SELECT workout_exercise_id AS linkId, exercise_id, local_date AS date
      FROM link_metrics
      WHERE local_date >= ? AND local_date < ?
        AND ${linkMetricsSqlFilter(allSets, wantCompleted)}
      ORDER BY local_date DESC, order_index DESC`,
    );

    let currentDate = '';
    const pendingForDate = new Map<string, { linkId: string; date: string }>();

    const flushPendingDate = () => {
      for (const [exId, match] of pendingForDate) {
        const target = unresolvedLinksByExercise.get(exId)!;

        for (const linkId of target.linkIds) {
          previousByLink[linkId] = match;
        }

        remaining.delete(exId);
      }

      pendingForDate.clear();
    };

    for (const row of cursor.iterate(rangeStart, maxBoundDate)) {
      if (currentDate && row.date !== currentDate) {
        flushPendingDate();
        if (remaining.size === 0) {
          break;
        }
      }

      currentDate = row.date;
      const boundDate = remaining.get(row.exercise_id);

      if (!boundDate || row.date >= boundDate) {
        continue;
      }

      pendingForDate.set(row.exercise_id, {
        linkId: row.linkId,
        date: row.date,
      });
    }

    flushPendingDate();
  }

  return {
    revision: readRevision(db),
    totalRecordedDays,
    dates,
    nextCursor,
    workouts,
    workout_exercises: visibleLinks,
    sets: visibleSets,
    previousByLink,
  };
}

export type AnalyticsQueryOptions = {
  exercise_id?: string;
  start?: string;
  end?: string;
  muscle?: string;
  completion?: string;
};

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

export type AnalyticsOverviewQueryOptions = {
  start?: string;
  end?: string;
  muscle?: string;
};

const compareCodeUnits = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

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

export function readAnalyticsExerciseDetail(
  db: DbExecutor,
  exerciseId: string,
): AnalyticsExerciseDetailData {
  const revision = readRevision(db);
  const exercise = db
    .select()
    .from(exercises)
    .where(eq(exercises.id, exerciseId))
    .get();

  if (!exercise) {
    return {
      revision,
      exercise_id: exerciseId,
      sessions: [],
    };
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
    return {
      revision,
      exercise_id: exerciseId,
      sessions: [],
    };
  }

  const sets = readSetsByLinkIds(
    db,
    linkRows.map((row) => row.id),
  );
  const setsByLink = groupBy(sets, (set) => set.workout_exercise_id);

  return {
    revision,
    exercise_id: exerciseId,
    sessions: buildExerciseAnalyticsSessions(
      exercise,
      linkRows.map((row) => ({
        date: row.date,
        order_index: row.order_index,
        sets: setsByLink.get(row.id) ?? [],
      })),
    ),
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
