import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import {
  clampHistoryLimit,
  parseNoteSearchTerms,
  resolvePreviousLinksInPage,
  sliceHistoryPageDates,
  type PreviousLinkRef,
  type UnresolvedExerciseGroup,
} from '../../shared/historyQuery.js';
import { groupBy } from '../../shared/recordIndex.js';
import type {
  AppState,
  HistoryPageData,
  SetData,
} from '../../shared/schemas.js';
import type { HistoryQueryOptions } from '../domain/repositories.js';
import { DateRange } from '../domain/values/DateRange.js';
import { fromStoredSet } from './codecs.js';
import {
  cardioSets,
  exercises,
  linkMetrics,
  strengthSets,
  workoutExercises,
  workoutSessions,
} from './schema.js';
import { RevisionLedger } from './RevisionLedger.js';
import {
  queryInSqliteChunks,
  type DbExecutor,
  type OrmDatabase,
} from './sqliteBatches.js';
import {
  SESSION_RECORDED,
  linkMetricsFilter,
  linkMetricsSqlFilter,
  setHasInput,
} from './sqlRules.js';

function escapeLikePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function filterDatesByNoteTerms(
  db: DbExecutor,
  candidateDates: readonly string[],
  terms: readonly string[],
): string[] {
  if (candidateDates.length === 0 || terms.length === 0) {
    return [...candidateDates];
  }

  let matchedDates = new Set<string>(candidateDates);

  for (const term of terms) {
    if (matchedDates.size === 0) {
      break;
    }

    const pattern = escapeLikePattern(term);
    const termHits = new Set<string>();
    const collectHit = (date: string) => {
      if (matchedDates.has(date)) {
        termHits.add(date);
      }
    };

    // メモ保有行のみの部分カバリングインデックス(WHERE notes != '')を先頭スキャンさせ、
    // 候補日付集合との積集合を JS の O(1) Set 照合で取ることで IN(数百日) の逆走査を避ける。
    for (const row of db
      .select({ local_date: workoutSessions.local_date })
      .from(workoutSessions)
      .where(
        and(
          sql`${workoutSessions.notes} != ''`,
          sql`LOWER(${workoutSessions.notes}) LIKE ${pattern} ESCAPE '\\'`,
        ),
      )
      .all()) {
      collectHit(row.local_date);
    }

    for (const row of db
      .selectDistinct({ local_date: workoutSessions.local_date })
      .from(workoutExercises)
      .innerJoin(
        workoutSessions,
        eq(workoutSessions.id, workoutExercises.session_id),
      )
      .where(
        and(
          sql`${workoutExercises.notes} != ''`,
          sql`LOWER(${workoutExercises.notes}) LIKE ${pattern} ESCAPE '\\'`,
        ),
      )
      .all()) {
      collectHit(row.local_date);
    }

    for (const row of db
      .selectDistinct({ local_date: workoutSessions.local_date })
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
          sql`${strengthSets.notes} != ''`,
          sql`LOWER(${strengthSets.notes}) LIKE ${pattern} ESCAPE '\\'`,
        ),
      )
      .all()) {
      collectHit(row.local_date);
    }

    for (const row of db
      .selectDistinct({ local_date: workoutSessions.local_date })
      .from(cardioSets)
      .innerJoin(
        workoutExercises,
        eq(workoutExercises.id, cardioSets.workout_exercise_id),
      )
      .innerJoin(
        workoutSessions,
        eq(workoutSessions.id, workoutExercises.session_id),
      )
      .where(
        and(
          sql`${cardioSets.notes} != ''`,
          sql`LOWER(${cardioSets.notes}) LIKE ${pattern} ESCAPE '\\'`,
        ),
      )
      .all()) {
      collectHit(row.local_date);
    }

    matchedDates = termHits;
  }

  return candidateDates.filter((date) => matchedDates.has(date));
}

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

function loadVisiblePageRecords(
  db: DbExecutor,
  pageDates: readonly string[],
  exerciseId: string,
  muscle: string,
  allSets: boolean,
  wantCompleted: number,
) {
  const workouts = queryInSqliteChunks(pageDates, (slice) =>
    db
      .select()
      .from(workoutSessions)
      .where(inArray(workoutSessions.local_date, slice))
      .all(),
  ).sort((a, b) => b.local_date.localeCompare(a.local_date));

  const sessionIds = workouts.map((row) => row.id);
  const rawLinks = queryInSqliteChunks(sessionIds, (ids) =>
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
  const linkExercises = queryInSqliteChunks(linkExerciseIds, (ids) =>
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
    ...queryInSqliteChunks(candidateLinkIds, (ids) =>
      db
        .select()
        .from(strengthSets)
        .where(
          and(
            inArray(strengthSets.workout_exercise_id, ids),
            setHasInput(strengthSets),
          ),
        )
        .all()
        .map(fromStoredSet),
    ),
    ...queryInSqliteChunks(candidateLinkIds, (ids) =>
      db
        .select()
        .from(cardioSets)
        .where(
          and(
            inArray(cardioSets.workout_exercise_id, ids),
            setHasInput(cardioSets),
          ),
        )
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

  return { workouts, visibleLinks, visibleSets };
}

function resolveUnresolvedPreviousLinks(
  orm: OrmDatabase,
  unresolvedByExercise: Map<string, UnresolvedExerciseGroup>,
  previousByLink: Record<string, PreviousLinkRef>,
  rangeStart: string,
  allSets: boolean,
  wantCompleted: number,
) {
  if (unresolvedByExercise.size === 0) {
    return;
  }

  if (unresolvedByExercise.size === 1) {
    const [[singleExId, { boundDate, linkIds }]] = [
      ...unresolvedByExercise.entries(),
    ];
    const hit = orm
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

    return;
  }

  let maxBoundDate = '';

  for (const { boundDate } of unresolvedByExercise.values()) {
    if (boundDate > maxBoundDate) {
      maxBoundDate = boundDate;
    }
  }

  const remaining = new Map<string, string>();

  for (const [exId, { boundDate }] of unresolvedByExercise) {
    remaining.set(exId, boundDate);
  }

  // PKの逆順スキャンで一時B-Treeを避け、同一日内の最小order_indexを日単位で確定する
  const cursor = orm.$client.query<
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
  const pendingForDate = new Map<string, PreviousLinkRef>();

  const flushPendingDate = () => {
    for (const [exId, match] of pendingForDate) {
      const target = unresolvedByExercise.get(exId)!;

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

/**
 * 履歴ノート画面向けに、絞り込み条件に一致する全日付と現在ページの記録データを返す。
 * `cursor` で次ページをたどりつつ、`until_date` 指定時は前回ジャンプ先の日付まで一括取得する。
 */
export function readHistoryPage(
  orm: OrmDatabase,
  options: HistoryQueryOptions = {},
): HistoryPageData {
  const range = options.range ?? new DateRange();
  const rangeStart = range.sqlStart();
  const rangeEnd = range.sqlEnd();
  const exerciseId = options.exercise_id || '';
  const muscle = options.muscle || '';
  const completion = options.completion || 'all';
  const searchTerms = parseNoteSearchTerms(options.query);
  const limit = clampHistoryLimit(options.limit);
  const allSets = completion === 'all';
  const wantCompleted = Number(completion === 'completed');

  const unfiltered =
    range.isOpenEnded() &&
    !exerciseId &&
    !muscle &&
    allSets &&
    searchTerms.length === 0;

  const matchedDates = queryMatchingHistoryDates(
    orm,
    rangeStart,
    rangeEnd,
    exerciseId,
    muscle,
    allSets,
    wantCompleted,
  );
  const dates =
    searchTerms.length > 0
      ? filterDatesByNoteTerms(orm, matchedDates, searchTerms)
      : matchedDates;
  const totalRecordedDays = unfiltered
    ? dates.length
    : (orm
        .select({ count: sql<number>`COUNT(*)` })
        .from(workoutSessions)
        .where(SESSION_RECORDED)
        .get()?.count ?? 0);
  const { pageDates, nextCursor } = sliceHistoryPageDates(dates, {
    cursor: options.cursor?.value,
    untilDate: options.until_date?.value,
    limit,
  });

  if (pageDates.length === 0) {
    return {
      revision: new RevisionLedger(orm).read().value,
      totalRecordedDays,
      dates,
      nextCursor: null,
      workouts: [],
      workout_exercises: [],
      sets: [],
      previousByLink: {},
    };
  }

  const { workouts, visibleLinks, visibleSets } = loadVisiblePageRecords(
    orm,
    pageDates,
    exerciseId,
    muscle,
    allSets,
    wantCompleted,
  );

  // 1) ページ内で完結する前回リンクをO(N)で解決し、2) ページ最古回だけ降順カーソル早期終了で取得する
  const { previousByLink, unresolvedByExercise } = resolvePreviousLinksInPage(
    workouts,
    visibleLinks,
  );

  resolveUnresolvedPreviousLinks(
    orm,
    unresolvedByExercise,
    previousByLink,
    rangeStart,
    allSets,
    wantCompleted,
  );

  return {
    revision: new RevisionLedger(orm).read().value,
    totalRecordedDays,
    dates,
    nextCursor,
    workouts,
    workout_exercises: visibleLinks,
    sets: visibleSets,
    previousByLink,
  };
}
