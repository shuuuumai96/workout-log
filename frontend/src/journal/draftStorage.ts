import type { AppState, MutationInspectPayload } from '../../../shared/schemas';
import {
  applyJournalChanges,
  type JournalPatch,
} from '../../../shared/journalChanges';
import { isStorageConstraintError, logRecoverable } from '../lib/logger';
import { evictBootstrapCache } from './bootstrapCache';

export const DRAFT_PREFIX = 'workout-log-draft:';
const DRAFT_VERSION = 3;

export type StoredDraft = { key: string; text: string };

export type ParsedDraft = {
  mutationId: string;
  changes: JournalPatch;
  sent?: JournalPatch;
  sentMutationId?: string;
};

function updatedAt(key: string, text: string) {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      // 読み取れない下書きもファイルに退避できるよう、一覧には残す。
      logRecoverable('下書きの更新時刻メタデータの解析に失敗しました', error);

      return (
        Date.parse(key.slice(DRAFT_PREFIX.length, key.lastIndexOf(':'))) || 0
      );
    }

    throw error;
  }

  const date =
    typeof parsed === 'object' && parsed !== null
      ? (parsed as { updatedAt?: unknown }).updatedAt
      : undefined;

  if (typeof date === 'number' && Number.isFinite(date)) {
    return date;
  }

  return Date.parse(key.slice(DRAFT_PREFIX.length, key.lastIndexOf(':'))) || 0;
}

export function readDrafts() {
  const drafts: { draft: StoredDraft; updatedAt: number }[] = [];

  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);

    if (!key?.startsWith(DRAFT_PREFIX)) {
      continue;
    }

    const text = localStorage.getItem(key);

    if (text !== null) {
      drafts.push({ draft: { key, text }, updatedAt: updatedAt(key, text) });
    }
  }

  return drafts
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ draft }) => draft);
}

/**
 * 未保存差分を `localStorage` へ退避する。
 * 容量上限に達した場合は再取得可能なブートストラップキャッシュを先に削除して再試行し、入力保全を優先する。
 */
export function keepDraft(
  changes: JournalPatch,
  mutationId: string,
  own?: StoredDraft,
  sent?: { changes: JournalPatch; mutationId: string },
): StoredDraft {
  const now = Date.now();
  const key =
    own?.key ??
    `${DRAFT_PREFIX}${new Date(now).toISOString()}:${crypto.randomUUID()}`;
  const text = JSON.stringify({
    version: DRAFT_VERSION,
    updatedAt: now,
    mutationId,
    changes,
    sent: sent?.changes,
    sentMutationId: sent?.mutationId,
  });

  try {
    localStorage.setItem(key, text);
  } catch (error) {
    if (!isStorageConstraintError(error)) {
      throw error;
    }

    logRecoverable(
      '下書き保存でストレージ容量制限に達したためキャッシュを退避して再試行します',
      error,
    );
    evictBootstrapCache();
    localStorage.setItem(key, text);
  }

  return { key, text };
}

/** 内容が一致する場合のみ下書きを削除し、別タブが書き換えた新しい下書きを誤削除しない。 */
export function clearDraft(draft: StoredDraft | undefined) {
  if (draft && localStorage.getItem(draft.key) === draft.text) {
    localStorage.removeItem(draft.key);
  }
}

export function parseDraft(text: string): ParsedDraft | null {
  const value = JSON.parse(text) as {
    version?: number;
    mutationId?: string;
    changes?: JournalPatch;
    sent?: JournalPatch;
    sentMutationId?: string;
  };

  if (value.version !== DRAFT_VERSION || !value.changes) {
    return null;
  }

  return {
    mutationId: value.mutationId || crypto.randomUUID(),
    changes: value.changes,
    sent: value.sent,
    sentMutationId: value.sentMutationId,
  };
}

export function collectChangesScope(
  ...patches: (JournalPatch | undefined)[]
): MutationInspectPayload {
  const exercises = new Set<string>();
  const workouts = new Set<string>();
  const workoutExercises = new Set<string>();
  const sets = new Set<string>();
  const templates = new Set<string>();
  const templateExercises = new Set<string>();
  const settings = new Set<string>();
  const dates = new Set<string>();

  for (const patch of patches) {
    if (!patch) {
      continue;
    }

    for (const side of [patch.before, patch.after]) {
      side.exercises.forEach((row) => exercises.add(row.id));
      side.workouts.forEach((row) => {
        workouts.add(row.id);
        dates.add(row.local_date);
      });
      side.workout_exercises.forEach((row) => workoutExercises.add(row.id));
      side.sets.forEach((row) => sets.add(row.id));
      side.workout_templates.forEach((row) => templates.add(row.id));
      side.template_exercises.forEach((row) => templateExercises.add(row.id));
      Object.keys(side.settings).forEach((key) => settings.add(key));
    }
  }

  return {
    exercises: [...exercises],
    workouts: [...workouts],
    workout_exercises: [...workoutExercises],
    sets: [...sets],
    workout_templates: [...templates],
    template_exercises: [...templateExercises],
    settings: [...settings],
    dates: [...dates],
  };
}

/**
 * 下書き差分を現在のサーバー状態へ安全に復元する。
 * - 先行送信（`sent`）がサーバーへ反映済みなら、それを一度戻してから最新差分を適用する。
 * - 応答喪失だけで同一差分がサーバーへ既に保存済みなら二重適用せずそのまま完了扱いにする。
 * - 他端末の変更と衝突して適用できない場合は `null` を返し、上書きを防ぐ。
 */
export function resumeDraft(text: string, currentSlice: AppState) {
  const parsed = parseDraft(text);

  if (!parsed) {
    return null;
  }

  const { changes, sent } = parsed;
  const resumed = { ...currentSlice };

  // 先行保存が反映済みなら、それを戻してから最新の入力を適用する。
  if (sent) {
    const beforeSend = { ...currentSlice };

    if (
      applyJournalChanges(beforeSend, reverse(sent)) &&
      applyJournalChanges(beforeSend, changes)
    ) {
      return { data: beforeSend, mutationId: crypto.randomUUID() };
    }
  }

  if (applyJournalChanges(resumed, changes)) {
    return { data: resumed, mutationId: parsed.mutationId };
  }

  // 応答が届く前にページを閉じても、同じ差分を保存済みなら再適用しない。
  return applyJournalChanges({ ...resumed }, reverse(changes))
    ? { data: resumed, mutationId: parsed.mutationId }
    : null;
}

function reverse({ before, after }: JournalPatch): JournalPatch {
  return { before: after, after: before };
}
