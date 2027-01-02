import { groupBy } from './recordIndex.js';
import type { WorkoutExerciseRecord, WorkoutRecord } from './schemas.js';

export const DEFAULT_HISTORY_PAGE_LIMIT = 20;

export const MIN_HISTORY_PAGE_LIMIT = 1;

export const MAX_HISTORY_PAGE_LIMIT = 200;

export type PreviousLinkRef = {
  linkId: string;
  date: string;
};

export type UnresolvedExerciseGroup = {
  boundDate: string;
  linkIds: string[];
};

/**
 * 履歴メモ横断検索のクエリ文字列を、空白区切り・小文字化済みの検索語配列へ正規化する。
 * SQLite アダプタとローカルインメモリアダプタで同一のトークン化規則を共有する。
 */
export function parseNoteSearchTerms(rawQuery?: string): string[] {
  return (rawQuery ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** 履歴一覧の取得件数を `[MIN_HISTORY_PAGE_LIMIT, MAX_HISTORY_PAGE_LIMIT]` へ正規化する。 */
export function clampHistoryLimit(raw?: number | string | null): number {
  const numeric = typeof raw === 'number' ? raw : Number(raw);

  if (!Number.isFinite(numeric) || numeric === 0) {
    return DEFAULT_HISTORY_PAGE_LIMIT;
  }

  return Math.max(
    MIN_HISTORY_PAGE_LIMIT,
    Math.min(Math.trunc(numeric), MAX_HISTORY_PAGE_LIMIT),
  );
}

/**
 * 降順ソート済みの履歴日付配列から、現在ページに表示する日付と `nextCursor` を切り出す。
 * `untilDate` 指定時は対象日を含むページ末尾に余白（`DEFAULT_HISTORY_PAGE_LIMIT`）を付けて一括展開する。
 */
export function sliceHistoryPageDates(
  descendingDates: readonly string[],
  options: {
    cursor?: string;
    untilDate?: string;
    limit?: number;
  } = {},
): { pageDates: string[]; nextCursor: string | null } {
  const limit = clampHistoryLimit(options.limit);
  const afterCursor = options.cursor
    ? descendingDates.filter((date) => date < options.cursor!)
    : descendingDates;

  let pageLength = limit;

  if (options.untilDate) {
    const targetIndex = afterCursor.findIndex(
      (date) => date <= options.untilDate!,
    );

    if (targetIndex >= pageLength) {
      pageLength = targetIndex + DEFAULT_HISTORY_PAGE_LIMIT;
    }
  }

  const pageDates = afterCursor.slice(0, pageLength);
  const nextCursor =
    afterCursor.length > pageDates.length ? (pageDates.at(-1) ?? null) : null;

  return { pageDates, nextCursor };
}

/**
 * ページ内で完結する前回リンクを O(N) で解決し、ページ最古回として未解決の種目群を返す。
 * `workouts` は `local_date` 降順、`visibleLinks` は `order_index` 昇順を前提とする。
 */
export function resolvePreviousLinksInPage(
  workouts: readonly Pick<WorkoutRecord, 'id' | 'local_date'>[],
  visibleLinks: readonly Pick<
    WorkoutExerciseRecord,
    'id' | 'session_id' | 'exercise_id'
  >[],
): {
  previousByLink: Record<string, PreviousLinkRef>;
  unresolvedByExercise: Map<string, UnresolvedExerciseGroup>;
} {
  const previousByLink: Record<string, PreviousLinkRef> = {};
  const visibleBySession = groupBy(visibleLinks, (link) => link.session_id);
  const lastInPageByExercise = new Map<string, PreviousLinkRef>();
  const unresolvedByExercise = new Map<string, UnresolvedExerciseGroup>();

  for (let index = workouts.length - 1; index >= 0; index -= 1) {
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
        const entry = unresolvedByExercise.get(link.exercise_id);

        if (entry) {
          entry.linkIds.push(link.id);
        } else {
          unresolvedByExercise.set(link.exercise_id, {
            boundDate: workout.local_date,
            linkIds: [link.id],
          });
        }
      }
    }

    for (let linkIndex = dayLinks.length - 1; linkIndex >= 0; linkIndex -= 1) {
      const link = dayLinks[linkIndex];

      lastInPageByExercise.set(link.exercise_id, {
        linkId: link.id,
        date: workout.local_date,
      });
    }
  }

  return { previousByLink, unresolvedByExercise };
}
