import { useLayoutEffect, useSyncExternalStore } from 'react';
import { Provider, useAtomValue } from 'jotai';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { App as KonstaApp } from 'konsta/react';
import { localDate } from '../../../shared/domain';
import { preloadAnalysisChunks } from '../features/history';
import { JournalLifecycle, preloadInitialJournal, themeAtom } from '../journal';
import { DEMO_MODE } from '../lib/api';
import { ANDROID_APP } from '../lib/connectionConfig';
import { syncNativeStatusBar } from '../lib/nativeBridge';
import {
  isStorageConstraintError,
  logClassifiedError,
  logUnexpectedError,
} from '../lib/logger';
import App from './App';
import { ErrorBoundary } from './ErrorBoundary';

const CHUNK_RELOAD_KEY = 'workout-log-chunk-reload';
const CHUNK_RELOAD_FLAG = '1';
const VITE_PRELOAD_ERROR_EVENT = 'vite:preloadError';
const WINDOW_LOAD_EVENT = 'load';
const WINDOW_ERROR_EVENT = 'error';
const UNHANDLED_REJECTION_EVENT = 'unhandledrejection';

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');

const USE_HASH_ROUTER = DEMO_MODE || ANDROID_APP;

function initialLocation() {
  if (!USE_HASH_ROUTER) {
    return {
      pathname: window.location.pathname,
      search: window.location.search,
    };
  }

  const hashPath = window.location.hash.replace(/^#/, '') || '/';
  const [pathname, query = ''] = hashPath.split('?', 2);

  return {
    pathname: pathname.startsWith('/') ? pathname : `/${pathname}`,
    search: query ? `?${query}` : '',
  };
}

function subscribeToSystemTheme(onChange: () => void) {
  systemTheme.addEventListener('change', onChange);

  return () => systemTheme.removeEventListener('change', onChange);
}

const INITIAL_CHUNK_PRELOADERS: Record<string, (search: string) => void> = {
  '/history': (search) => {
    if (new URLSearchParams(search).get('tab') !== 'analysis') {
      return;
    }

    preloadAnalysisChunks();
  },
};

function preloadInitialChunks(pathname: string, search: string) {
  if (!Object.hasOwn(INITIAL_CHUNK_PRELOADERS, pathname)) {
    return;
  }

  INITIAL_CHUNK_PRELOADERS[pathname](search);
}

/** 初期データの先行取得・グローバルエラー監視・Service Worker登録を行う。 */
export function initializeApp() {
  const initial = initialLocation();

  preloadInitialJournal(initial.pathname, initial.search, localDate());
  preloadInitialChunks(initial.pathname, initial.search);

  window.addEventListener(WINDOW_ERROR_EVENT, (event) => {
    logUnexpectedError(
      '未捕捉の例外が発生しました',
      event.error ?? event.message,
    );
  });

  window.addEventListener(UNHANDLED_REJECTION_EVENT, (event) => {
    logUnexpectedError('未処理の非同期エラーが発生しました', event.reason);
  });

  window.addEventListener(VITE_PRELOAD_ERROR_EVENT, (event) => {
    try {
      if (sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
        return;
      }

      sessionStorage.setItem(CHUNK_RELOAD_KEY, CHUNK_RELOAD_FLAG);
    } catch (error) {
      logClassifiedError(
        'チャンク再読み込み制御の保存に失敗しました',
        error,
        isStorageConstraintError,
      );

      return;
    }

    event.preventDefault();
    window.location.reload();
  });

  window.addEventListener(WINDOW_LOAD_EVENT, () => {
    try {
      sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    } catch (error) {
      logClassifiedError(
        'チャンク再読み込み制御の解除に失敗しました',
        error,
        isStorageConstraintError,
      );
    }
  });

  if (
    !DEMO_MODE &&
    !ANDROID_APP &&
    'serviceWorker' in navigator &&
    import.meta.env.PROD
  ) {
    void navigator.serviceWorker.register('/sw.js');
  }
}

function AppShell() {
  const theme = useAtomValue(themeAtom);
  const systemDark = useSyncExternalStore(
    subscribeToSystemTheme,
    () => systemTheme.matches,
  );
  const dark = theme === 'system' ? systemDark : theme === 'dark';

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    const themeColor = dark ? '#000000' : '#efeff4';

    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute('content', themeColor));
    syncNativeStatusBar(dark);
  }, [dark]);

  const Router = USE_HASH_ROUTER ? HashRouter : BrowserRouter;

  return (
    <Router>
      <KonstaApp
        theme="ios"
        dark={dark}
        safeAreas
        className="grid h-dvh! min-h-0! grid-rows-[auto_minmax(0,1fr)] overflow-hidden"
      >
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </KonstaApp>
    </Router>
  );
}

/** Provider・ライフサイクル・テーマ・ルーターを束ねるアプリケーション最上位コンポーネント。 */
export function AppRoot() {
  return (
    <Provider>
      <JournalLifecycle />
      <AppShell />
    </Provider>
  );
}
