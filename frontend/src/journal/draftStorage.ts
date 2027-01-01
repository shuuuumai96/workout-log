import type { AppState } from '../../../shared/schemas';
import {
  applyJournalChanges,
  type JournalPatch,
} from '../../../shared/journalChanges';
import { RECORD_KEYS } from '../../../shared/state';
import { DRAFT_STORAGE_PREFIX } from '../lib/earlyFetch';
import {
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';
import { evictBootstrapCache } from './bootstrapCache';

export const DRAFT_PREFIX = DRAFT_STORAGE_PREFIX;

export const DRAFT_SAVE_WARNING_MESSAGE =
  '端末に下書きを保存できません。保存が終わるまでページを閉じないでください。';
const DRAFT_VERSION = 3;
const DEFAULT_DEBOUNCE_MS = 250;

export type StoredDraft = { key: string; text: string };

export type ParsedDraft = {
  mutationId: string;
  changes: JournalPatch;
  sent?: JournalPatch;
  sentMutationId?: string;
};

export type PendingDraftInput = {
  changes: JournalPatch;
  mutationId: string;
  sent?: { changes: JournalPatch; mutationId: string };
};

export type DraftStore = {
  scheduleEdit: (
    task: PendingDraftInput,
    existingDraft?: StoredDraft,
  ) => StoredDraft;
  writeImmediately: (
    task: PendingDraftInput,
    existingDraft?: StoredDraft,
    restored?: StoredDraft,
  ) => StoredDraft;
  flush: () => StoredDraft | undefined;
  cancel: () => void;
  clear: (stateDraft?: StoredDraft, restored?: StoredDraft) => void;
  onWriteError: (listener: (error: unknown) => void) => () => void;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAppStateShape(value: unknown): value is AppState {
  if (!isPlainRecord(value) || !isPlainRecord(value.settings)) {
    return false;
  }

  return RECORD_KEYS.every((key) => Array.isArray(value[key]));
}

function isJournalPatchShape(value: unknown): value is JournalPatch {
  return (
    isPlainRecord(value) &&
    isAppStateShape(value.before) &&
    isAppStateShape(value.after)
  );
}

function createDraftKey(now = Date.now()) {
  return `${DRAFT_PREFIX}${new Date(now).toISOString()}:${crypto.randomUUID()}`;
}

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

  const date = isPlainRecord(parsed) ? parsed.updatedAt : undefined;

  if (typeof date === 'number' && Number.isFinite(date)) {
    return date;
  }

  return Date.parse(key.slice(DRAFT_PREFIX.length, key.lastIndexOf(':'))) || 0;
}

export function readDrafts(): StoredDraft[] {
  if (typeof localStorage === 'undefined') {
    return [];
  }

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
  const key = own?.key ?? createDraftKey(now);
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
  if (
    typeof localStorage !== 'undefined' &&
    draft &&
    localStorage.getItem(draft.key) === draft.text
  ) {
    localStorage.removeItem(draft.key);
  }
}

/** 破棄直後の端末内下書きを元のキー・内容で冪等に復元する。既存キーがある場合は上書きしない。 */
export function restoreDraft(draft: StoredDraft | undefined): boolean {
  if (typeof localStorage === 'undefined' || !draft) {
    return false;
  }

  if (localStorage.getItem(draft.key) !== null) {
    return false;
  }

  try {
    localStorage.setItem(draft.key, draft.text);
  } catch (error) {
    if (!isStorageConstraintError(error)) {
      throw error;
    }

    logRecoverable(
      '下書き復元でストレージ容量制限に達したためキャッシュを退避して再試行します',
      error,
    );
    evictBootstrapCache();
    localStorage.setItem(draft.key, draft.text);
  }

  return true;
}

export function parseDraft(text: string): ParsedDraft | null {
  const parsed: unknown = JSON.parse(text);

  if (!isPlainRecord(parsed) || parsed.version !== DRAFT_VERSION) {
    return null;
  }

  if (!isJournalPatchShape(parsed.changes)) {
    return null;
  }

  if (parsed.sent !== undefined && !isJournalPatchShape(parsed.sent)) {
    return null;
  }

  return {
    mutationId:
      typeof parsed.mutationId === 'string' && parsed.mutationId.length > 0
        ? parsed.mutationId
        : crypto.randomUUID(),
    changes: parsed.changes,
    sent: parsed.sent,
    sentMutationId:
      typeof parsed.sentMutationId === 'string'
        ? parsed.sentMutationId
        : undefined,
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

/**
 * 連続入力中の下書きデバウンス保存・キー発番・離脱時の即時フラッシュを単一箇所へ隠蔽する。
 */
export function createDraftStore(debounceMs = DEFAULT_DEBOUNCE_MS): DraftStore {
  let pendingTask: (PendingDraftInput & { key: string }) | undefined;
  let writeHandle: ReturnType<typeof setTimeout> | undefined;
  let lastWrittenDraft: StoredDraft | undefined;
  const writeErrorListeners = new Set<(error: unknown) => void>();

  function cancel() {
    if (writeHandle !== undefined) {
      clearTimeout(writeHandle);
      writeHandle = undefined;
    }

    pendingTask = undefined;
  }

  function flush(): StoredDraft | undefined {
    if (writeHandle !== undefined) {
      clearTimeout(writeHandle);
      writeHandle = undefined;
    }

    if (!pendingTask) {
      return lastWrittenDraft;
    }

    const task = pendingTask;

    pendingTask = undefined;
    const written = keepDraft(
      task.changes,
      task.mutationId,
      { key: task.key, text: lastWrittenDraft?.text ?? '' },
      task.sent,
    );

    lastWrittenDraft = written;

    return written;
  }

  function scheduleEdit(
    task: PendingDraftInput,
    existingDraft?: StoredDraft,
  ): StoredDraft {
    const key = existingDraft?.key ?? lastWrittenDraft?.key ?? createDraftKey();

    pendingTask = { key, ...task };
    if (writeHandle !== undefined) {
      clearTimeout(writeHandle);
    }

    writeHandle = setTimeout(() => {
      writeHandle = undefined;
      try {
        flush();
      } catch (error) {
        logClassifiedError(
          '下書きの遅延保存に失敗しました',
          error,
          isStorageConstraintError,
        );
        for (const listener of writeErrorListeners) {
          listener(error);
        }
      }
    }, debounceMs);

    return existingDraft ?? { key, text: '' };
  }

  function writeImmediately(
    task: PendingDraftInput,
    existingDraft?: StoredDraft,
    restored?: StoredDraft,
  ): StoredDraft {
    cancel();
    const written = keepDraft(
      task.changes,
      task.mutationId,
      existingDraft,
      task.sent,
    );

    lastWrittenDraft = written;
    clearDraft(restored);

    return written;
  }

  function clear(stateDraft?: StoredDraft, restored?: StoredDraft) {
    cancel();
    clearDraft(restored);
    clearDraft(lastWrittenDraft);
    clearDraft(stateDraft);
    lastWrittenDraft = undefined;
  }

  function onWriteError(listener: (error: unknown) => void) {
    writeErrorListeners.add(listener);

    return () => {
      writeErrorListeners.delete(listener);
    };
  }

  return {
    scheduleEdit,
    writeImmediately,
    flush,
    cancel,
    clear,
    onWriteError,
  };
}
