import { startEarlyFetches } from './earlyFetch';

const isDemoMode = typeof __DEMO_MODE__ !== 'undefined' && __DEMO_MODE__;
const isAndroidApp = typeof __ANDROID_APP__ !== 'undefined' && __ANDROID_APP__;

if (
  !isDemoMode &&
  !isAndroidApp &&
  typeof window !== 'undefined' &&
  typeof fetch === 'function'
) {
  startEarlyFetches(window.location.pathname, window.location.search);
}
