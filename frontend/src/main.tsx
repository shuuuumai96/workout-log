import { useLayoutEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider, useAtomValue } from 'jotai';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { App as KonstaApp } from 'konsta/react';
import App from './app/App';
import { ErrorBoundary } from './app/ErrorBoundary';
import { DEMO_MODE } from './lib/api';
import {
  isStorageConstraintError,
  logClassifiedError,
  logUnexpectedError,
} from './lib/logger';
import { themeAtom } from './lib/theme';
import { localDate } from '../../shared/domain';
import { JournalLifecycle, preloadInitialJournal } from './journal';
import './styles/index.css';

const CHUNK_RELOAD_KEY = 'workout-log-chunk-reload';
const CHUNK_RELOAD_FLAG = '1';
const VITE_PRELOAD_ERROR_EVENT = 'vite:preloadError';
const WINDOW_LOAD_EVENT = 'load';
const WINDOW_ERROR_EVENT = 'error';
const UNHANDLED_REJECTION_EVENT = 'unhandledrejection';

function initialLocation() {
  if (!DEMO_MODE) {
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

const initial = initialLocation();

preloadInitialJournal(initial.pathname, initial.search, localDate());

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

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');

function subscribeToSystemTheme(onChange: () => void) {
  systemTheme.addEventListener('change', onChange);

  return () => systemTheme.removeEventListener('change', onChange);
}

function Root() {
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
  }, [dark]);

  const Router = DEMO_MODE ? HashRouter : BrowserRouter;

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

createRoot(document.getElementById('root')!).render(
  <Provider>
    <JournalLifecycle />
    <Root />
  </Provider>,
);

if (!DEMO_MODE && 'serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/sw.js');
}
