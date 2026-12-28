import { useAtomValue } from 'jotai';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
} from '../lib/logger';
import { readDrafts, type StoredDraft } from './draftStorage';
import { journalRevisionAtom } from './journalCoreAtoms';
import type { ViewResource } from './viewResource';

export type UseViewResourceOptions<Data, Fallback = Data> = {
  enabled?: boolean;
  revision?: number;
  fallback: Fallback;
  errorMessage: string;
  logLabel: string;
  resetWhenDisabled?: boolean;
  /** 取得データを画面へ反映する前に条件分岐したい場合に指定する。falseを返すと今回の反映を見送る。 */
  shouldCommit?: (data: Data) => boolean;
};

type ResourceState<Data> = {
  data: Data;
  loaded: boolean;
  loading: boolean;
};

/**
 * `ViewResource` に対するキャッシュ即時反映・リビジョン追従・非同期再取得・キャンセル制御・エラー保持を統一するフック。
 * 呼び出し元は `cacheKey` の手組みや `journalRevisionAtom` の手動配線を意識せずに使える。
 */
export function useViewResource<Params, Data, Fallback = Data>(
  resource: ViewResource<Params, Data>,
  params: Params,
  options: UseViewResourceOptions<Data, Fallback>,
) {
  const journalRevision = useAtomValue(journalRevisionAtom);
  const revision = options.revision ?? journalRevision;
  const { enabled = true, resetWhenDisabled = false } = options;
  const cacheKey = resource.cacheKey(params);
  const paramsRef = useRef(params);
  const optionsRef = useRef(options);

  paramsRef.current = params;
  optionsRef.current = options;

  const [state, setState] = useState<ResourceState<Data | Fallback>>(() => {
    const cached = enabled ? resource.getCached(params)?.data : undefined;

    return cached !== undefined
      ? { data: cached, loaded: true, loading: false }
      : { data: options.fallback, loaded: false, loading: false };
  });
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const currentParams = paramsRef.current;
    const currentOptions = optionsRef.current;

    if (!enabled) {
      if (resetWhenDisabled) {
        setState({
          data: currentOptions.fallback,
          loaded: false,
          loading: false,
        });
        setError('');
      }

      return;
    }

    let cancelled = false;
    const cached = resource.getCached(currentParams)?.data;

    if (cached !== undefined) {
      setState((prev) =>
        prev.data === cached && prev.loaded && !prev.loading
          ? prev
          : { data: cached, loaded: true, loading: false },
      );
    } else {
      setState((prev) => (prev.loading ? prev : { ...prev, loading: true }));
    }

    setError('');
    void resource
      .load(currentParams, revision)
      .then((next) => {
        if (cancelled) {
          return;
        }

        const latestOptions = optionsRef.current;

        if (latestOptions.shouldCommit && !latestOptions.shouldCommit(next)) {
          return;
        }

        setState((prev) =>
          prev.data === next && prev.loaded && !prev.loading
            ? prev
            : { data: next, loaded: true, loading: false },
        );
        setError('');
      })
      .catch((caughtError) => {
        const latestOptions = optionsRef.current;

        logClassifiedError(
          latestOptions.logLabel,
          caughtError,
          isExpectedRequestError,
        );
        if (!cancelled) {
          setError(latestOptions.errorMessage);
          setState((prev) =>
            prev.loaded && !prev.loading
              ? prev
              : { ...prev, loaded: true, loading: false },
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [resource, enabled, cacheKey, revision, reloadToken, resetWhenDisabled]);

  const setData = useCallback(
    (
      updater:
        (Data | Fallback) | ((current: Data | Fallback) => Data | Fallback),
    ) => {
      setState((prev) => ({
        data:
          typeof updater === 'function'
            ? (updater as (current: Data | Fallback) => Data | Fallback)(
                prev.data,
              )
            : updater,
        loaded: true,
        loading: false,
      }));
    },
    [],
  );

  const reload = useCallback(() => {
    setReloadToken((count) => count + 1);
  }, []);

  return {
    data: state.data,
    loaded: state.loaded,
    loading: state.loading,
    error,
    setData,
    setError,
    reload,
  };
}

const EMPTY_DRAFTS: StoredDraft[] = [];
const draftListeners = new Set<() => void>();
let cachedDraftSnapshot: StoredDraft[] = EMPTY_DRAFTS;

function notifyDraftListeners() {
  for (const listener of draftListeners) {
    listener();
  }
}

function sameDraftList(
  left: readonly StoredDraft[],
  right: readonly StoredDraft[],
) {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.key === right[index].key && item.text === right[index].text,
    )
  );
}

function readStoredDraftsSnapshot(): StoredDraft[] {
  try {
    const next = readDrafts();

    if (!sameDraftList(cachedDraftSnapshot, next)) {
      cachedDraftSnapshot = next;
    }

    return cachedDraftSnapshot;
  } catch (error) {
    logClassifiedError(
      '端末内の下書き一覧の読み出しに失敗しました',
      error,
      isStorageConstraintError,
    );

    return EMPTY_DRAFTS;
  }
}

function subscribeStoredDrafts(onStoreChange: () => void) {
  draftListeners.add(onStoreChange);
  const handleStorage = () => onStoreChange();

  window.addEventListener('storage', handleStorage);

  return () => {
    draftListeners.delete(onStoreChange);
    window.removeEventListener('storage', handleStorage);
  };
}

/** `localStorage` に残った未保存下書き一覧を `useSyncExternalStore` で購読する。 */
export function useStoredDrafts(enabled: boolean) {
  const drafts = useSyncExternalStore(
    subscribeStoredDrafts,
    () => (enabled ? readStoredDraftsSnapshot() : EMPTY_DRAFTS),
    () => EMPTY_DRAFTS,
  );
  const refresh = useCallback(() => {
    notifyDraftListeners();
  }, []);

  return { drafts, refresh };
}
