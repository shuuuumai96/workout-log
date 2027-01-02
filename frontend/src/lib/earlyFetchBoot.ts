import { startEarlyFetches } from './earlyFetch';

const THEME_STORAGE_KEY = 'workout-log.theme';
const DARK_THEME_COLOR = '#000000';
const LIGHT_THEME_COLOR = '#efeff4';

const isDemoMode = typeof __DEMO_MODE__ !== 'undefined' && __DEMO_MODE__;
const isAndroidApp = typeof __ANDROID_APP__ !== 'undefined' && __ANDROID_APP__;

/** React マウント前に保存済みテーマを即時適用し、ダークモード起動時の白フラッシュを防ぐ。 */
function applyInitialTheme() {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  let saved: string | null = null;

  try {
    saved =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(THEME_STORAGE_KEY)
        : null;
  } catch {
    saved = null;
  }

  const systemDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = saved === 'dark' || (saved !== 'light' && systemDark);

  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const themeColor = dark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;

  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute('content', themeColor));
}

applyInitialTheme();

if (
  !isDemoMode &&
  !isAndroidApp &&
  typeof window !== 'undefined' &&
  typeof fetch === 'function'
) {
  startEarlyFetches(window.location.pathname, window.location.search);
}
