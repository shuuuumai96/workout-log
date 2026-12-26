import { API_PATHS } from '../../../../shared/apiPaths';
import { api } from '../../lib/api';
import {
  isExpectedRequestError,
  isExpectedRuntimeConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import {
  cancelNativeTimerNotification,
  dismissNativeTimerNotifications,
  isNativeApp,
  scheduleNativeTimerNotification,
  showNativeTestNotification,
  triggerHaptic,
} from '../../lib/nativeBridge';

export const NOTIFICATION_TAG = 'workout-rest-timer';

export const SW_PUSHED_MESSAGE_TYPE = 'workout-rest-timer-pushed';

const TEST_AUTO_DISMISS_MS = 4_000;
const ICON_PATH = '/icon-192.png';
const RECORD_URL = '/record';
const VIBRATE_PATTERN = [250, 120, 250, 120, 400];
const FOREGROUND_VIBRATE_PATTERN = [200, 100, 200];
const CHIME_FIRST_HZ = 880;
const CHIME_SECOND_HZ = 1318.5;
const CHIME_SECOND_DELAY_S = 0.13;
const CHIME_NOTE_DURATION_S = 0.22;
const CHIME_PEAK_GAIN = 0.18;
const CHIME_MIN_GAIN = 0.0001;

type RichNotificationOptions = NotificationOptions & {
  renotify?: boolean;
  vibrate?: number[];
};

const NOTIFICATIONS: Record<
  'test' | 'end',
  { title: string; options: RichNotificationOptions }
> = {
  test: {
    title: '通知のテスト',
    options: {
      body: 'バックグラウンドでも休憩終了をお知らせします。',
      icon: ICON_PATH,
      badge: ICON_PATH,
      tag: NOTIFICATION_TAG,
      renotify: true,
      requireInteraction: false,
      data: { url: RECORD_URL },
    },
  },
  end: {
    title: '休憩終了',
    options: {
      body: '次のセットを始めましょう！',
      icon: ICON_PATH,
      badge: ICON_PATH,
      tag: NOTIFICATION_TAG,
      renotify: true,
      requireInteraction: true,
      vibrate: VIBRATE_PATTERN,
      data: { url: RECORD_URL },
    },
  },
};

let sharedAudioContext: AudioContext | null = null;

function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }

  return (
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  );
}

/** ユーザー操作時にAudioContextを準備し、終了時のチャイム再生を許可状態にする。 */
export function unlockTimerAudio() {
  try {
    const AudioContextClass = getAudioContextConstructor();

    if (!AudioContextClass) {
      return;
    }

    sharedAudioContext ??= new AudioContextClass();
    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume().catch((error) => {
        logClassifiedError(
          'タイマー用AudioContextの再開に失敗しました',
          error,
          isExpectedRuntimeConstraintError,
        );
      });
    }
  } catch (error) {
    logClassifiedError(
      'タイマー音声の初期化に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }
}

function scheduleNote(
  ctx: AudioContext,
  frequency: number,
  startTime: number,
  duration: number,
) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();

  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(frequency, startTime);
  gain.gain.setValueAtTime(CHIME_MIN_GAIN, startTime);
  gain.gain.linearRampToValueAtTime(CHIME_PEAK_GAIN, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(CHIME_MIN_GAIN, startTime + duration);

  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}

export function playTimerCompletionFeedback() {
  triggerHaptic('success');

  try {
    navigator.vibrate?.(FOREGROUND_VIBRATE_PATTERN);
  } catch (error) {
    logClassifiedError(
      'バイブレーション再生に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }

  try {
    const AudioContextClass = getAudioContextConstructor();

    if (!AudioContextClass) {
      return;
    }

    sharedAudioContext ??= new AudioContextClass();
    const ctx = sharedAudioContext;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch((error) => {
        logClassifiedError(
          'タイマー終了時のAudioContext再開に失敗しました',
          error,
          isExpectedRuntimeConstraintError,
        );
      });
    }

    const now = ctx.currentTime;

    scheduleNote(ctx, CHIME_FIRST_HZ, now, CHIME_NOTE_DURATION_S);
    scheduleNote(
      ctx,
      CHIME_SECOND_HZ,
      now + CHIME_SECOND_DELAY_S,
      CHIME_NOTE_DURATION_S + 0.08,
    );
  } catch (error) {
    logClassifiedError(
      'タイマー終了チャイムの再生に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }
}

async function getActiveRegistration() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return undefined;
  }

  return navigator.serviceWorker.getRegistration();
}

export async function dismissTimerNotifications() {
  if (isNativeApp()) {
    await dismissNativeTimerNotifications();

    return;
  }

  try {
    const registration = await getActiveRegistration();
    const notifications = await registration?.getNotifications?.({
      tag: NOTIFICATION_TAG,
    });

    notifications?.forEach((item) => item.close());
  } catch (error) {
    logClassifiedError(
      'タイマー通知の消去に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }
}

export async function showTimerNotification(
  kind: keyof typeof NOTIFICATIONS,
): Promise<boolean> {
  if (isNativeApp()) {
    if (kind === 'test') {
      return showNativeTestNotification();
    }

    return true;
  }

  const { title, options } = NOTIFICATIONS[kind];
  const registration = await getActiveRegistration();

  if (registration?.active) {
    await registration.showNotification(title, options);
    if (kind === 'test') {
      const timer = setTimeout(() => {
        void dismissTimerNotifications();
      }, TEST_AUTO_DISMISS_MS);

      void timer;
    }

    return true;
  }

  const notification = new Notification(title, options);

  if (kind === 'test') {
    setTimeout(() => notification.close(), TEST_AUTO_DISMISS_MS);
  }

  return true;
}

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding)
    .replaceAll('-', '+')
    .replaceAll('_', '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);

  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }

  return bytes;
}

export async function ensurePushSubscriptionEndpoint(): Promise<string | null> {
  try {
    const registration = await getActiveRegistration();

    if (!registration?.active || !registration.pushManager) {
      return null;
    }

    const existing = await registration.pushManager.getSubscription();

    if (existing?.endpoint) {
      return existing.endpoint;
    }

    const { publicKey } = await api<{ publicKey: string }>(
      API_PATHS.pushVapidPublicKey,
      undefined,
      'GET',
    );
    const created = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(publicKey),
    });

    return created.endpoint || null;
  } catch (error) {
    logClassifiedError(
      'Web Push購読情報の取得に失敗しました',
      error,
      (cause) =>
        isExpectedRequestError(cause) ||
        isExpectedRuntimeConstraintError(cause),
    );

    return null;
  }
}

export async function scheduleServerTimerPush(
  fireAtMs: number,
): Promise<boolean> {
  if (isNativeApp()) {
    return scheduleNativeTimerNotification(fireAtMs);
  }

  const endpoint = await ensurePushSubscriptionEndpoint();

  if (!endpoint) {
    return false;
  }

  try {
    await api(API_PATHS.pushTimer, { endpoint, fireAtMs }, 'PUT');

    return true;
  } catch (error) {
    logClassifiedError(
      'サーバー側の休憩タイマーPush予約に失敗しました',
      error,
      isExpectedRequestError,
    );

    return false;
  }
}

export async function cancelServerTimerPush(): Promise<void> {
  if (isNativeApp()) {
    await cancelNativeTimerNotification();

    return;
  }

  try {
    const registration = await getActiveRegistration();
    const existing = await registration?.pushManager?.getSubscription();

    if (!existing?.endpoint) {
      return;
    }

    await api(
      API_PATHS.pushTimerCancel,
      { endpoint: existing.endpoint },
      'POST',
    );
  } catch (error) {
    logClassifiedError(
      'サーバー側の休憩タイマーPush取消に失敗しました',
      error,
      (cause) =>
        isExpectedRequestError(cause) ||
        isExpectedRuntimeConstraintError(cause),
    );
  }
}
