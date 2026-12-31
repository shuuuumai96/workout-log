import { atom } from 'jotai/vanilla';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';
import { errorMessage, journalAtom, loadingAtom } from './journalCoreAtoms';
import { fetchBootstrap } from './journalPersistence';
import { commitBootstrapAtom } from './journalTransitions';
import { extractBootstrap } from './snapshotSlices';

/**
 * マスターデータ（bootstrap）を読み込み、必要に応じてキャッシュ済み日別スライスを同期する。
 * 通信中に未保存編集が始まった場合や、すでに新しい revision を保持している場合は古い応答を捨てる。
 */
export const loadJournalAtom = atom(
  null,
  async (get, set, forceReloadSlices = false) => {
    const start = get(journalAtom);

    if (start.edit || get(loadingAtom)) {
      return;
    }

    set(loadingAtom, true);
    const cachedBootstrap = start.saved
      ? extractBootstrap(start.saved)
      : undefined;
    const result = await fetchBootstrap(
      forceReloadSlices ? undefined : cachedBootstrap,
    ).catch((error: unknown) => {
      logClassifiedError(
        '初期データの読み込みに失敗しました',
        error,
        isExpectedRequestError,
      );

      return errorMessage(error);
    });

    set(loadingAtom, false);
    const current = get(journalAtom);

    if (typeof result === 'string') {
      if (!current.edit && current.saved === start.saved) {
        set(journalAtom, { ...current, failure: 'loadFailed', error: result });
      }

      return;
    }

    if (
      current.edit ||
      (current.saved &&
        current.saved !== start.saved &&
        current.saved.revision > result.revision)
    ) {
      return;
    }

    const revisionChanged: boolean =
      Boolean(forceReloadSlices) || result.revision !== start.saved?.revision;

    if (!revisionChanged && start.saved && result === cachedBootstrap) {
      if (current.failure || current.error) {
        set(journalAtom, { ...current, failure: undefined, error: '' });
      }

      return;
    }

    set(commitBootstrapAtom, {
      result,
      startSaved: start.saved,
      forceReloadSlices: Boolean(forceReloadSlices),
      revisionChanged,
    });
  },
);
