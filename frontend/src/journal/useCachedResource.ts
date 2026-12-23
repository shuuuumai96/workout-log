import { useCallback, useEffect, useRef, useState } from 'react';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';

export type UseCachedResourceOptions<Data> = {
  enabled?: boolean;
  cacheKey: string;
  revision: number;
  readCache: () => Data | undefined;
  load: () => Promise<Data>;
  fallback: Data;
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
 * キャッシュ即時反映・非同期再取得・キャンセル制御・エラー保持・再試行を統一的に扱うフック。
 */
export function useCachedResource<Data>(
  options: UseCachedResourceOptions<Data>,
) {
  const {
    enabled = true,
    cacheKey,
    revision,
    resetWhenDisabled = false,
  } = options;
  const optionsRef = useRef(options);

  optionsRef.current = options;

  const [state, setState] = useState<ResourceState<Data>>(() => {
    const cached = enabled ? options.readCache() : undefined;

    return cached !== undefined
      ? { data: cached, loaded: true, loading: false }
      : { data: options.fallback, loaded: false, loading: false };
  });
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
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
    const cached = currentOptions.readCache();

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
    void currentOptions
      .load()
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
  }, [enabled, cacheKey, revision, reloadToken, resetWhenDisabled]);

  const setData = useCallback((updater: Data | ((current: Data) => Data)) => {
    setState((prev) => ({
      data:
        typeof updater === 'function'
          ? (updater as (current: Data) => Data)(prev.data)
          : updater,
      loaded: true,
      loading: false,
    }));
  }, []);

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
