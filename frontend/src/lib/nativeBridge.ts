import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, type PermissionState } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import {
  LocalNotifications,
  type Channel,
  type LocalNotificationSchema,
} from '@capacitor/local-notifications';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isExpectedRuntimeConstraintError, logClassifiedError } from './logger';

export type HapticKind =
  'selection' | 'light' | 'medium' | 'success' | 'warning';

const REST_TIMER_NOTIFICATION_ID = 1001;
const TEST_TIMER_NOTIFICATION_ID = 1002;
const ANDROID_IMPORTANCE_HIGH = 4;
const STATUS_BAR_DARK_COLOR = '#000000';
const STATUS_BAR_LIGHT_COLOR = '#efeff4';

const NATIVE_PERMISSION_MAP: Record<PermissionState, NotificationPermission> = {
  granted: 'granted',
  denied: 'denied',
  prompt: 'default',
  'prompt-with-rationale': 'default',
};

const HAPTIC_HANDLERS: Record<HapticKind, () => Promise<void>> = {
  selection: () => Haptics.selectionChanged(),
  light: () => Haptics.impact({ style: ImpactStyle.Light }),
  medium: () => Haptics.impact({ style: ImpactStyle.Medium }),
  success: () => Haptics.notification({ type: NotificationType.Success }),
  warning: () => Haptics.notification({ type: NotificationType.Warning }),
};

export const REST_TIMER_CHANNEL = {
  id: 'workout-rest-timer',
  name: '休憩タイマー',
  description: '休憩終了時にサウンドとバイブレーションで通知します。',
  importance: ANDROID_IMPORTANCE_HIGH,
  vibration: true,
  visibility: 1,
} as const satisfies Channel;

let channelInitialized = false;

export function mapNativePermissionState(
  display: PermissionState,
): NotificationPermission {
  return NATIVE_PERMISSION_MAP[display];
}

export function buildNativeTimerNotification(
  fireAtMs: number,
): LocalNotificationSchema {
  return {
    id: REST_TIMER_NOTIFICATION_ID,
    title: '休憩終了',
    body: '次のセットを始めましょう！',
    channelId: REST_TIMER_CHANNEL.id,
    autoCancel: true,
    foreground: true,
    isExactNotification: true,
    schedule: {
      at: new Date(fireAtMs),
      allowWhileIdle: true,
    },
  };
}

/**
 * テスト通知は AlarmManager を経由せず即時表示する。
 * Android では短い遅延の schedule 指定でも AlarmManager の最小遅延や省電力制御で
 * 数秒〜数十秒以上のラグが生じるため、schedule と exact alarm を付けない。
 */
export function buildNativeTestNotification(): LocalNotificationSchema {
  return {
    id: TEST_TIMER_NOTIFICATION_ID,
    title: '通知のテスト',
    body: 'バックグラウンドやスリープ中でも休憩終了をお知らせします。',
    channelId: REST_TIMER_CHANNEL.id,
    autoCancel: true,
    foreground: true,
    isExactNotification: false,
  };
}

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
    await LocalNotifications.createChannel(REST_TIMER_CHANNEL);
  } catch (error) {
    channelInitialized = false;
    logClassifiedError(
      'Android通知チャンネルの初期化に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );
  }
}

export async function checkNativeNotificationPermission(): Promise<NotificationPermission> {
  if (!isNativeApp()) {
    return 'default';
  }

  try {
    const current = await LocalNotifications.checkPermissions();

    return mapNativePermissionState(current.display);
  } catch (error) {
    logClassifiedError(
      'ネイティブ通知権限の確認に失敗しました',
      error,
      isExpectedRuntimeConstraintError,
    );

    return 'default';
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
    const result = await LocalNotifications.schedule({
      notifications: [buildNativeTimerNotification(fireAtMs)],
    });

    if (result.warning) {
      logClassifiedError(
        'ネイティブ休憩タイマー通知が非厳密アラームで予約されました',
        new Error(`${result.warning.code}: ${result.warning.message}`),
        () => true,
      );
    }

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

export async function dismissNativeTimerNotifications(): Promise<void> {
  if (!isNativeApp()) {
    return;
  }

  try {
    await LocalNotifications.removeDeliveredNotificationsById({
      ids: [REST_TIMER_NOTIFICATION_ID],
    });
  } catch (error) {
    logClassifiedError(
      'ネイティブタイマー通知の消去に失敗しました',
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
      notifications: [buildNativeTestNotification()],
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

/** 意味のある操作確定時に触覚フィードバックを返す。 */
export function triggerHaptic(kind: HapticKind) {
  if (!isNativeApp()) {
    return;
  }

  void HAPTIC_HANDLERS[kind]().catch(() => undefined);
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
