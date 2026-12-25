import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isExpectedRuntimeConstraintError, logClassifiedError } from './logger';

export type HapticKind =
  'selection' | 'light' | 'medium' | 'success' | 'warning';

const REST_TIMER_NOTIFICATION_ID = 1001;
const TEST_TIMER_NOTIFICATION_ID = 1002;
const TEST_NOTIFICATION_DELAY_MS = 500;
const REST_TIMER_CHANNEL_ID = 'workout-rest-timer';
const STATUS_BAR_DARK_COLOR = '#000000';
const STATUS_BAR_LIGHT_COLOR = '#efeff4';

let channelInitialized = false;

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

async function ensureTimerChannel() {
  if (channelInitialized || !isNativeAndroid()) {
    return;
  }

  channelInitialized = true;
  try {
    await LocalNotifications.createChannel({
      id: REST_TIMER_CHANNEL_ID,
      name: '休憩タイマー',
      description: '休憩終了時にサウンドとバイブレーションで通知します。',
      importance: 5,
      vibration: true,
      visibility: 1,
    });
  } catch (error) {
    channelInitialized = false;
    logClassifiedError(
      'Android通知チャンネルの初期化に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }
}

export async function requestNativeNotificationPermission(): Promise<boolean> {
  if (!isNativeApp()) {
    return false;
  }

  try {
    const current = await LocalNotifications.checkPermissions();

    if (current.display === 'granted') {
      return true;
    }

    const requested = await LocalNotifications.requestPermissions();

    return requested.display === 'granted';
  } catch (error) {
    logClassifiedError(
      'ネイティブ通知権限の確認に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );

    return false;
  }
}

export async function scheduleNativeTimerNotification(
  fireAtMs: number,
): Promise<boolean> {
  if (!isNativeApp() || !(await requestNativeNotificationPermission())) {
    return false;
  }

  await ensureTimerChannel();

  try {
    await LocalNotifications.cancel({
      notifications: [{ id: REST_TIMER_NOTIFICATION_ID }],
    });
    await LocalNotifications.schedule({
      notifications: [
        {
          id: REST_TIMER_NOTIFICATION_ID,
          title: '休憩終了',
          body: '次のセットを始めましょう！',
          channelId: REST_TIMER_CHANNEL_ID,
          schedule: {
            at: new Date(fireAtMs),
            allowWhileIdle: true,
          },
        },
      ],
    });

    return true;
  } catch (error) {
    logClassifiedError(
      'ネイティブ休憩タイマー通知の予約に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );

    return false;
  }
}

export async function cancelNativeTimerNotification(): Promise<void> {
  if (!isNativeApp()) {
    return;
  }

  try {
    await LocalNotifications.cancel({
      notifications: [{ id: REST_TIMER_NOTIFICATION_ID }],
    });
  } catch (error) {
    logClassifiedError(
      'ネイティブ休憩タイマー通知の取消に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }
}

export async function showNativeTestNotification(): Promise<boolean> {
  if (!isNativeApp() || !(await requestNativeNotificationPermission())) {
    return false;
  }

  await ensureTimerChannel();

  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: TEST_TIMER_NOTIFICATION_ID,
          title: '通知のテスト',
          body: 'バックグラウンドやスリープ中でも休憩終了をお知らせします。',
          channelId: REST_TIMER_CHANNEL_ID,
          schedule: {
            at: new Date(Date.now() + TEST_NOTIFICATION_DELAY_MS),
            allowWhileIdle: true,
          },
        },
      ],
    });

    return true;
  } catch (error) {
    logClassifiedError(
      'ネイティブテスト通知の送信に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );

    return false;
  }
}

async function runHaptic(kind: HapticKind) {
  switch (kind) {
    case 'selection':
      await Haptics.selectionChanged();
      break;
    case 'light':
      await Haptics.impact({ style: ImpactStyle.Light });
      break;
    case 'medium':
      await Haptics.impact({ style: ImpactStyle.Medium });
      break;
    case 'success':
      await Haptics.notification({ type: NotificationType.Success });
      break;
    case 'warning':
      await Haptics.notification({ type: NotificationType.Warning });
      break;
  }
}

/** 意味のある操作確定時に触覚フィードバックを返す。 */
export function triggerHaptic(kind: HapticKind) {
  if (!isNativeApp()) {
    return;
  }

  void runHaptic(kind).catch(() => undefined);
}

/** 書き出したJSONファイルを端末キャッシュへ一時保存し、Android共有シートで保存・共有する。 */
export async function shareNativeTextFile(
  filename: string,
  content: string,
  title: string,
): Promise<boolean> {
  if (!isNativeApp()) {
    return false;
  }

  const written = await Filesystem.writeFile({
    path: filename,
    data: content,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });

  await Share.share({
    title,
    url: written.uri,
    dialogTitle: title,
  });

  return true;
}

export function syncNativeStatusBar(dark: boolean) {
  if (!isNativeApp()) {
    return;
  }

  void StatusBar.setStyle({
    style: dark ? Style.Dark : Style.Light,
  }).catch(() => undefined);

  if (isNativeAndroid()) {
    void StatusBar.setBackgroundColor({
      color: dark ? STATUS_BAR_DARK_COLOR : STATUS_BAR_LIGHT_COLOR,
    }).catch(() => undefined);
  }
}

export function registerAndroidBackHandler(handler: () => boolean): () => void {
  if (!isNativeAndroid()) {
    return () => undefined;
  }

  let disposed = false;
  const listenerPromise = CapacitorApp.addListener('backButton', () => {
    if (!handler()) {
      void CapacitorApp.minimizeApp().catch(() => undefined);
    }
  });

  return () => {
    if (disposed) {
      return;
    }

    disposed = true;
    void listenerPromise.then((handle) => handle.remove());
  };
}
