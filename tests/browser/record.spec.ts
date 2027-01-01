import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext, type Page } from './fixtures';
import type { AppState } from '../../shared/schemas';
import { emptyState } from '../../shared/state';
import { localDate } from '../../shared/domain';
import { shiftDate } from '../../frontend/src/lib/dates';
import { readTestDatabase, replaceTestDatabase } from './helpers';

const MOBILE_WIDTH = 390;
const DESKTOP_VIEWPORT = { width: 1280, height: 900 };
const EXERCISE_NAME = 'スクワット';
const CUSTOM_EXERCISE_NAME = '自分用スクワット';
const AUTOSAVE_OBSERVATION_MS = 250;
const SHOULD_CAPTURE_SCREENSHOTS = process.env.CAPTURE_SCREENSHOTS === '1';

async function maybeScreenshot(
  page: Page,
  options: Parameters<Page['screenshot']>[0],
) {
  if (SHOULD_CAPTURE_SCREENSHOTS) {
    await page.screenshot(options);
  }
}

async function replaceTestState(request: APIRequestContext, data: AppState) {
  await replaceTestDatabase(request, data);
}

function recordedState(): AppState {
  const data = emptyState();
  const timestamp = new Date().toISOString();
  const identity = () => ({
    id: randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });
  const exercise = {
    ...identity(),
    name: EXERCISE_NAME,
    muscle_group: '脚',
    equipment: 'barbell' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const workout = { ...identity(), local_date: localDate(), notes: '' };
  const link = {
    ...identity(),
    session_id: workout.id,
    exercise_id: exercise.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };

  data.exercises.push(exercise);
  data.workouts.push(workout);
  data.workout_exercises.push(link);
  data.sets.push({
    ...identity(),
    workout_exercise_id: link.id,
    set_index: 0,
    weight_kg: 42.5,
    reps: 10,
    assistance_kg: null,
    rir: null,
    set_type: 'normal',
    is_completed: true,
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: '%',
    notes: '',
  });

  return data;
}

async function expectRoute(page: Page, pathname: string) {
  await expect.poll(() => new URL(page.url()).pathname).toBe(pathname);
}

async function expectNoHorizontalScroll(page: Page, width = MOBILE_WIDTH) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}

test.beforeEach(async ({ request }) => {
  await replaceTestState(request, emptyState());
});

test.describe('タッチ操作', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [320, MOBILE_WIDTH]) {
    test(`幅${width}pxでセット行が指に追従し、削除をタップできる`, async ({
      page,
      request,
    }) => {
      const data = recordedState();
      const remaining = { ...data.sets[0], id: randomUUID(), set_index: 1 };

      data.sets.push(remaining);
      await replaceTestState(request, data);
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/record');

      const row = page.getByRole('group', { name: '1セット目', exact: true });
      const details = row.getByRole('button', { name: 'セット1の詳細' });
      const content = page.locator('.set-swipe-content').first();
      const action = page.locator('.set-swipe-action').first();
      const remove = page.getByRole('button', { name: 'セット1を削除' });
      const touch = await page.context().newCDPSession(page);

      // 閉じている通常時は背面削除ボタンを非表示にし、端からの色滲みを防ぐ。
      await expect(action).toHaveCSS('visibility', 'hidden');

      const fingerDown = (x: number, y: number) =>
        touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y }],
        });
      const fingerMove = (x: number, y: number) =>
        touch.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y }],
        });
      const fingerUp = () =>
        touch.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });

      await details.scrollIntoViewIfNeeded();
      const bounds = (await details.boundingBox())!;
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;

      await fingerDown(x, y);
      await fingerMove(x - 24, y);
      await expect(content).toHaveCSS('translate', '-24px');
      // 閾値(0.11px/ms)未満のゆっくりした引き戻しとして離す。
      await page.waitForTimeout(240);
      await fingerUp();
      await expect(content).toHaveCSS('translate', '0px');
      await expect(remove).toHaveCount(0);

      await fingerDown(x, y);
      await fingerMove(x - 30, y);
      await expect(content).toHaveCSS('translate', '-30px');
      await fingerMove(x - 60, y);
      await expect(content).toHaveCSS('translate', '-60px');
      await fingerUp();
      await expect(remove).toBeVisible();
      await expect(content).toHaveCSS('translate', '-80px');
      await expect(row.getByLabel('重量 kg')).toHaveValue('42.5');
      await expectNoHorizontalScroll(page, width);

      await fingerDown(x - 80, y);
      await fingerMove(x - 35, y);
      await expect(content).toHaveCSS('translate', '-35px');
      await fingerUp();
      await expect(content).toHaveCSS('translate', '0px');
      await expect(remove).toHaveCount(0);

      await page.reload();
      await details.scrollIntoViewIfNeeded();
      const ready = (await details.boundingBox())!;

      await touch.send('Input.synthesizeScrollGesture', {
        x,
        y: ready.y + ready.height / 2,
        xDistance: -60,
        gestureSourceType: 'touch',
      });
      await expect(remove).toBeVisible();
      await expect(content).toHaveCSS('translate', '-80px');

      await remove.tap();
      await expect(page.getByRole('group', { name: '2セット目' })).toHaveCount(
        0,
      );
      const undoButton = page.getByRole('button', {
        name: '元に戻す',
        exact: true,
      });

      await expect(undoButton).toBeVisible();
      await undoButton.tap();
      await expect(
        page.getByRole('group', { name: '2セット目' }),
      ).toBeVisible();

      await details.scrollIntoViewIfNeeded();
      const restoredBounds = (await details.boundingBox())!;

      await touch.send('Input.synthesizeScrollGesture', {
        x,
        y: restoredBounds.y + restoredBounds.height / 2,
        xDistance: -60,
        gestureSourceType: 'touch',
      });
      await expect(remove).toBeVisible();
      await remove.tap();
      await expect(page.getByRole('group', { name: '2セット目' })).toHaveCount(
        0,
      );
      await expect(page.locator('.status')).toHaveText('保存済み');
      await page.reload();
      await expect(row.getByLabel('重量 kg')).toHaveValue('42.5');
      const stored = (await readTestDatabase(request)).data;

      expect(stored.sets.map(({ id }) => id)).toEqual([remaining.id]);

      await details.scrollIntoViewIfNeeded();
      const reloaded = (await details.boundingBox())!;
      const reloadedY = reloaded.y + reloaded.height / 2;

      await fingerDown(x, reloadedY);
      await fingerMove(x - 10, reloadedY - 45);
      await expect(content).toHaveCSS('translate', '0px');
      await fingerUp();
      await expect(remove).toHaveCount(0);
    });
  }

  test('通常モーション有効時にスワイプ削除を閉じた後、背面ボタンが非表示へ戻りシート開閉も完了する', async ({
    page,
    request,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const data = recordedState();

    await replaceTestState(request, data);
    await page.setViewportSize({ width: MOBILE_WIDTH, height: 844 });
    await page.goto('/record');

    const row = page.getByRole('group', { name: '1セット目', exact: true });
    const details = row.getByRole('button', { name: 'セット1の詳細' });
    const content = page.locator('.set-swipe-content').first();
    const action = page.locator('.set-swipe-action').first();
    const remove = page.getByRole('button', { name: 'セット1を削除' });
    const touch = await page.context().newCDPSession(page);

    await expect(action).toHaveCSS('visibility', 'hidden');
    await details.scrollIntoViewIfNeeded();
    const bounds = (await details.boundingBox())!;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;

    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y }],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x - 64, y }],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(remove).toBeVisible();
    await expect(content).toHaveCSS('translate', '-80px');
    await expect(action).toHaveCSS('visibility', 'visible');

    // スワイプを閉じると、通常モーションのクローズ完了後に visibility: hidden へ戻る
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: x - 80, y }],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x - 35, y }],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(content).toHaveCSS('translate', '0px');
    await expect(action).toHaveCSS('visibility', 'hidden');

    // 通常モーション下でボトムシートの開閉も完了する
    await details.click();
    const dialog = page.getByRole('dialog');

    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });

  test('記録画面とカレンダーを左右スワイプして日付・月をめくれる', async ({
    page,
    request,
  }) => {
    const data = recordedState();
    const today = localDate();
    const yesterday = shiftDate(today, -1);
    const olderDate = shiftDate(today, -14);

    data.workouts.push({
      ...data.workouts[0],
      id: randomUUID(),
      local_date: olderDate,
      notes: '2週間前のメモ',
    });
    await replaceTestState(request, data);
    await page.setViewportSize({ width: MOBILE_WIDTH, height: 844 });
    await page.goto(`/record?date=${today}`);

    const touch = await page.context().newCDPSession(page);
    const swipe = async (
      box: { x: number; y: number; width: number; height: number },
      dx: number,
    ) => {
      const startX = box.x + box.width / 2;
      const startY = box.y + box.height / 2;

      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: startX, y: startY }],
      });
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX + dx * 0.4, y: startY }],
      });
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX + dx, y: startY }],
      });
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    };

    const heading = page.locator('.workout-heading').first();

    await expect(heading).toBeVisible();
    await swipe((await heading.boundingBox())!, 90);
    await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(
      yesterday,
    );
    await expectNoHorizontalScroll(page, MOBILE_WIDTH);

    const emptyView = page.locator('.record-empty');

    await expect(emptyView).toBeVisible();
    await swipe((await emptyView.boundingBox())!, -90);
    await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(today);

    await page.goto('/history');
    const notebook = page.getByRole('navigation', { name: 'ノートの日付索引' });
    const notebookGrid = notebook.locator('.date-calendar-grid');
    const initialWeek = await notebook.locator('span').first().textContent();

    await expect(notebookGrid).toBeVisible();
    await swipe((await notebookGrid.boundingBox())!, 90);
    await expect(notebook.locator('span').first()).not.toHaveText(
      initialWeek ?? '',
    );
    await swipe((await notebookGrid.boundingBox())!, -90);
    await expect(notebook.locator('span').first()).toHaveText(
      initialWeek ?? '',
    );
    await expectNoHorizontalScroll(page, MOBILE_WIDTH);
  });
});

test('有酸素の時間を分・秒で切り替え、実時間を変えずに入力・保存できる', async ({
  page,
  request,
}) => {
  const data = recordedState();

  Object.assign(data.exercises[0], {
    name: 'トレッドミル',
    equipment: 'cardio',
    tracking_type: 'cardio',
  });
  Object.assign(data.sets[0], {
    weight_kg: null,
    reps: null,
    distance_km: 0.4,
    duration_seconds: 308,
  });
  await replaceTestState(request, data);
  await page.goto('/record');
  const units = page.locator('.time-unit-switch');

  await expect(page.getByLabel('時間 分', { exact: true })).toHaveValue('5.13');
  await units.getByRole('button', { name: '秒', exact: true }).click();
  await expect(page.getByLabel('時間 秒', { exact: true })).toHaveValue('308');
  expect((await readTestDatabase(request)).data.sets[0].duration_seconds).toBe(
    308,
  );
  await units.getByRole('button', { name: '分', exact: true }).click();
  await page.getByLabel('時間 分', { exact: true }).fill('10.5');
  await expect(page.locator('.status')).toHaveText('保存済み');
  expect((await readTestDatabase(request)).data.sets[0].duration_seconds).toBe(
    630,
  );
  await page.reload();
  await expect(page.getByLabel('時間 分', { exact: true })).toHaveValue('10.5');
  await units.getByRole('button', { name: '秒', exact: true }).click();
  await page.getByLabel('時間 秒', { exact: true }).fill('631');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await units.getByRole('button', { name: '分', exact: true }).click();
  await expect(page.getByLabel('時間 分', { exact: true })).toHaveValue(
    '10.52',
  );
  await units.getByRole('button', { name: '秒', exact: true }).click();
  await expect(page.getByLabel('時間 秒', { exact: true })).toHaveValue('631');
  await page.getByLabel('時間 秒', { exact: true }).fill('');
  await expect(page.locator('.status')).toHaveText('保存済み');
  const stored = (await readTestDatabase(request)).data;

  expect(stored.sets[0].duration_seconds).toBeNull();
  expect(stored.sets[0].is_completed).toBe(false);
  await expectNoHorizontalScroll(page);
});

test('メモを開かず読めて、タップして編集・保存できる', async ({
  page,
  request,
}) => {
  const data = recordedState();
  const notes = '肩をすくめない\n最後の2回はゆっくり';

  data.sets[0].notes = notes;
  data.workouts[0].notes = '今日は肩の可動域を意識';
  data.sets.push({
    ...data.sets[0],
    id: randomUUID(),
    set_index: 1,
    notes: '',
  });
  await replaceTestState(request, data);
  await page.goto('/record');
  const note = page.getByRole('button', {
    name: /セット1のメモを編集$/,
  });

  await expect(page.locator('.set-note')).toHaveCount(1);
  await expect(note).toHaveAccessibleName(
    `${notes} セット1のメモを編集`.replace(/\s+/g, ' '),
  );
  await expect(note).toContainText(notes);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.day-notes summary')).toContainText(
    data.workouts[0].notes,
  );
  await note.click();
  await page
    .getByLabel('セットメモ', { exact: true })
    .fill('次回も同じフォームで');
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(note).toContainText('次回も同じフォームで');
  await expect(note).toHaveAccessibleName(
    '次回も同じフォームで セット1のメモを編集',
  );
  await expect(note).toBeFocused();
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(note).toContainText('次回も同じフォームで');
  await page.setViewportSize({ width: 320, height: 844 });
  await expectNoHorizontalScroll(page, 320);
});

test.describe('休憩時間の入力', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [320, MOBILE_WIDTH]) {
    test(`幅${width}pxでプリセット・微調整・自由入力から休憩時間を設定できる`, async ({
      page,
      request,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await replaceTestState(request, recordedState());
      await page.clock.install();
      await page.goto(`/record?date=${localDate()}`);
      const timer = page.getByRole('region', {
        name: '休憩タイマー',
        exact: true,
      });
      const display = timer.getByRole('timer');
      const edit = timer.getByRole('button', { name: /休憩時間を編集/ });
      const start = timer.getByRole('button', { name: '開始', exact: true });
      const startPosition = await start.boundingBox();
      const sheet = page.getByRole('dialog', { name: '休憩時間の設定' });

      await edit.tap();
      await expect(sheet).toBeVisible();
      await expectNoHorizontalScroll(page, width);
      await sheet.getByRole('button', { name: '1:30', exact: true }).tap();
      await expect(sheet).toBeHidden();
      await expect(display).toHaveText('1:30');
      await expect(edit).toBeFocused();
      expect(await start.boundingBox()).toEqual(startPosition);
      await expectNoHorizontalScroll(page, width);

      await edit.tap();
      const minutes = sheet.getByRole('textbox', { name: '分', exact: true });
      const seconds = sheet.getByRole('textbox', { name: '秒', exact: true });

      await expect(minutes).toHaveValue('1');
      await expect(seconds).toHaveValue('30');
      await sheet.getByRole('button', { name: '−30秒', exact: true }).tap();
      await expect(minutes).toHaveValue('1');
      await expect(seconds).toHaveValue('00');
      await sheet
        .getByRole('button', { name: 'この時間に設定', exact: true })
        .tap();
      await expect(display).toHaveText('1:00');

      await edit.tap();
      await seconds.fill('60');
      await seconds.press('Enter');
      await expect(sheet.getByRole('alert')).toHaveText(
        '休憩時間は1秒〜24時間、秒は0〜59です。',
      );
      await seconds.press('Escape');
      await expect(display).toHaveText('1:00');

      await edit.tap();
      await seconds.fill('1');
      await sheet
        .getByRole('button', { name: 'この時間に設定', exact: true })
        .tap();
      await start.tap();
      await expect(timer).toHaveAttribute('data-running', 'true');
      await expect(display).toHaveText('1:01');
      await page.clock.fastForward('00:11');
      await expect(display).toHaveText('0:50');

      await edit.tap();
      await sheet
        .getByRole('region', { name: '現在の残り時間を調整' })
        .getByRole('button', { name: '+30秒', exact: true })
        .tap();
      await sheet.getByRole('button', { name: '閉じる' }).tap();
      await expect(display).toHaveText('1:20');

      await edit.tap();
      await sheet.getByRole('button', { name: '2:00', exact: true }).tap();
      await expect(timer).toHaveAttribute('data-running', 'true');
      await expect(display).toHaveText(/^1:4\d$/);
      await timer.getByRole('button', { name: '休憩タイマーをリセット' }).tap();
      await expect(display).toHaveText('2:00');

      await edit.tap();
      await minutes.fill('1440');
      await seconds.fill('00');
      await seconds.press('Enter');
      await expect(display).toHaveText('1440:00');
      await timer.getByRole('button', { name: '開始', exact: true }).tap();
      await expect(
        timer.getByRole('button', { name: '一時停止' }),
      ).toBeInViewport();
      await expectNoHorizontalScroll(page, width);
    });
  }
});

test('通知ポップアップは外側タップで閉じ、Web Push予約と完了後の自動リセットが動作する', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  const pushRequests: Array<{ method: string; url: string; body: unknown }> =
    [];

  await page.route('**/api/v1/push/**', async (route, req) => {
    const url = new URL(req.url()).pathname;

    if (url.endsWith('/vapid-public-key')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          publicKey: Buffer.alloc(65, 4).toString('base64url'),
        }),
      });

      return;
    }

    pushRequests.push({
      method: req.method(),
      url,
      body: req.postDataJSON(),
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ scheduled: !url.endsWith('/cancel') }),
    });
  });

  await page.addInitScript(() => {
    const notifications: Array<{ title: string; renotify?: boolean }> = [];
    const fakeSubscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-sub',
    };

    Object.assign(window, { testNotifications: notifications });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: class {
        static permission = 'default';

        static async requestPermission() {
          this.permission = 'granted';

          return 'granted';
        }

        constructor() {
          throw new Error('モバイルでは直接生成しない');
        }
      },
    });
    Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
      value: async () => ({
        active: {},
        pushManager: {
          getSubscription: async () => null,
          subscribe: async () => fakeSubscription,
        },
        getNotifications: async () => [],
        showNotification: async (
          title: string,
          options?: { renotify?: boolean },
        ) => {
          notifications.push({ title, renotify: options?.renotify });
        },
      }),
    });
  });
  await page.clock.install();
  await page.goto(`/record?date=${localDate()}`);
  const timer = page.getByRole('region', { name: '休憩タイマー', exact: true });

  await timer.getByLabel('休憩終了の通知').click();
  const popover = page.locator('.timer-notifications-popover');

  await expect(popover).toBeVisible();
  await timer.getByRole('button', { name: '通知を有効にしてテスト' }).click();
  await expect(popover.getByRole('status')).toContainText(
    'テスト通知を送信しました',
  );

  await page.getByRole('button', { name: '今日', exact: true }).click();
  await expect(popover).toBeHidden();

  await timer.getByRole('button', { name: /休憩時間を編集/ }).click();
  const sheet = page.getByRole('dialog', { name: '休憩時間の設定' });

  await sheet.getByRole('textbox', { name: '分', exact: true }).fill('0');
  const seconds = sheet.getByRole('textbox', { name: '秒', exact: true });

  await seconds.fill('1');
  await seconds.press('Enter');
  await timer.getByRole('button', { name: '開始', exact: true }).click();
  await expect.poll(() => pushRequests.length).toBe(1);
  expect(pushRequests[0].url).toBe('/api/v1/push/timer');

  await page.clock.fastForward('00:03');
  await expect(timer.locator('.timer-finished-badge')).toHaveText(
    '休憩終了！次のセットへ',
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              testNotifications: Array<{ title: string; renotify?: boolean }>;
            }
          ).testNotifications,
      ),
    )
    .toEqual([
      { title: '通知のテスト', renotify: true },
      { title: '休憩終了', renotify: true },
    ]);

  await page.clock.fastForward('00:03');
  await expect(timer).toHaveAttribute('data-finished', 'false');
  await expect(timer.getByRole('timer')).toHaveText('0:01');

  const reset = timer.getByRole('button', { name: '休憩タイマーをリセット' });
  const buttonBox = (await reset.boundingBox())!;
  const iconBox = (await reset.locator('svg').boundingBox())!;

  expect(iconBox.x + iconBox.width / 2).toBe(buttonBox.x + buttonBox.width / 2);
  expect(iconBox.y + iconBox.height / 2).toBe(
    buttonBox.y + buttonBox.height / 2,
  );
});

test('通知が拒否されている場合は設定の案内を表示する', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: { permission: 'denied', requestPermission: async () => 'denied' },
    });
  });
  await page.goto(`/record?date=${localDate()}`);
  await page.getByLabel('休憩終了の通知').click();
  await page.getByRole('button', { name: '通知を有効にしてテスト' }).click();
  await expect(page.locator('.notification-status')).toContainText(
    '通知がブロックされています',
  );
});

test('日付・単位・タイマーを上部に固定し、種目の入力欄を隠さない', async ({
  page,
  request,
}) => {
  const data = recordedState();
  const firstLink = data.workout_exercises[0];
  const secondExercise = {
    ...data.exercises[0],
    id: randomUUID(),
    name: 'ベンチプレス',
  };
  const secondLink = {
    ...firstLink,
    id: randomUUID(),
    exercise_id: secondExercise.id,
    order_index: 1,
  };

  data.exercises.push(secondExercise);
  data.workout_exercises.push(secondLink);
  const source = data.sets[0];
  const SETS_PER_EXERCISE = 8;

  data.sets = [firstLink, secondLink].flatMap((link) =>
    Array.from({ length: SETS_PER_EXERCISE }, (_, set_index) => ({
      ...source,
      id: randomUUID(),
      workout_exercise_id: link.id,
      set_index,
    })),
  );
  await replaceTestState(request, data);
  await page.clock.install();
  await page.goto(`/record?date=${localDate()}`);
  const first = page.getByRole('region', { name: EXERCISE_NAME, exact: true });
  const second = page.getByRole('region', {
    name: 'ベンチプレス',
    exact: true,
  });
  const timer = page.getByRole('region', { name: '休憩タイマー', exact: true });

  await expect(page.getByRole('timer')).toHaveCount(1);
  await expect(first.getByRole('timer')).toHaveCount(0);
  await expect(second.getByRole('timer')).toHaveCount(0);
  await expect(timer.getByRole('timer')).toHaveText('3:00');
  const controls = page.getByRole('region', {
    name: '記録の操作',
    exact: true,
  });

  await expect(controls.getByRole('timer')).toHaveCount(1);
  await timer.getByRole('button', { name: '開始', exact: true }).click();
  await page.clock.fastForward('01:00');
  await expect(timer.getByRole('timer')).toHaveText('2:00');
  await timer.getByRole('button', { name: '一時停止', exact: true }).click();
  await page.clock.fastForward('00:15');
  await expect(timer.getByRole('timer')).toHaveText('2:00');
  await timer.getByRole('button', { name: '再開', exact: true }).click();
  await page.clock.fastForward('00:10');
  await expect(timer.getByRole('timer')).toHaveText('1:50');
  await page.evaluate((id) => {
    const section = document.getElementById(`exercise-${id}`)!;

    document.querySelector('.app-scroll')!.scrollTo(0, section.offsetTop + 400);
  }, secondLink.id);
  const header = (await page.locator('.app-header').boundingBox())!;
  const pinnedControls = (await controls.boundingBox())!;

  expect(header.y).toBe(0);
  expect(pinnedControls.y).toBe(header.height);
  await expect(controls.locator('.record-toolbar')).toBeInViewport();
  expect(pinnedControls.height).toBeLessThanOrEqual(180);
  await expect(controls.getByLabel('記録日')).toBeInViewport();
  await expect(
    controls.getByRole('button', { name: 'kg', exact: true }),
  ).toBeInViewport();
  const timerPosition = await timer.boundingBox();

  await page.locator('.app-scroll').evaluate((el) => el.scrollBy(0, 80));
  expect(await timer.boundingBox()).toEqual(timerPosition);
  const input = second.getByLabel('重量 kg', { exact: true }).nth(3);

  await input.scrollIntoViewIfNeeded();
  const inputPosition = await input.boundingBox();

  await input.focus();
  await expect(second).toHaveAttribute('data-active', 'true');
  await expect(first).toHaveAttribute('data-active', 'false');
  await expect(second.locator('.set-row').nth(3)).toHaveAttribute(
    'data-active',
    'true',
  );
  expect(await input.boundingBox()).toEqual(inputPosition);
  expect((await input.boundingBox())!.y).toBeGreaterThanOrEqual(
    pinnedControls.y + pinnedControls.height,
  );
  await expect(page.getByRole('timer')).toHaveCount(1);
  await expect(
    timer.getByRole('button', { name: '一時停止', exact: true }),
  ).toBeInViewport();
  await page.getByRole('link', { name: '履歴', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveCount(0);
  await page.getByRole('link', { name: '記録', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveCount(1);
  await expect(timer.getByRole('timer')).toHaveText(/^1:(49|50)$/);
  await timer.getByRole('button', { name: '休憩タイマーをリセット' }).click();
  await expect(timer.getByRole('timer')).toHaveText('3:00');
  await expectNoHorizontalScroll(page);
  await timer.getByRole('button', { name: /休憩時間を編集/ }).click();
  const sheet = page.getByRole('dialog', { name: '休憩時間の設定' });
  const minutes = sheet.getByRole('textbox', { name: '分', exact: true });

  await expect(minutes).toBeInViewport();
  await minutes.fill('0');
  const seconds = sheet.getByRole('textbox', { name: '秒', exact: true });

  await seconds.fill('2');
  await seconds.press('Enter');
  await expect(timer.getByRole('timer')).toHaveText('0:02');
  await timer.getByRole('button', { name: '開始', exact: true }).click();
  await page.clock.fastForward('00:03');
  await expect(timer.getByRole('timer')).toHaveText('0:00');
  await expect(timer.locator('.timer-display')).toContainText('休憩終了');
  await page.clock.fastForward('00:04');
  await expect(timer.getByRole('timer')).toHaveText('0:02');
  await page.goto(`/record?date=${localDate()}#exercise-${secondLink.id}`);
  await expect(
    second.getByRole('heading', { name: 'ベンチプレス', exact: true }),
  ).toBeVisible();
  const controlsAfterJump = (await controls.boundingBox())!;

  expect((await second.boundingBox())!.y).toBeGreaterThanOrEqual(
    controlsAfterJump.y + controlsAfterJump.height,
  );
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.locator('.app-scroll').evaluate((el) => el.scrollBy(0, 400));
  expect((await controls.boundingBox())!.y).toBe(
    (await page.locator('.app-header').boundingBox())!.height,
  );
  await expect(controls.getByRole('timer')).toHaveCount(1);
});

test('ホームから種目を作成し、その場で3セットを記録・保存して履歴を開ける', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: '今日の種目を記録', exact: true })
    .click();
  await expectRoute(page, '/record/exercises');
  await expect(
    page.getByRole('heading', { name: '種目を選択', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '種目を登録', exact: true }).click();
  await page.getByLabel('種目名', { exact: true }).fill(CUSTOM_EXERCISE_NAME);
  await page
    .getByRole('combobox', { name: '部位', exact: true })
    .selectOption({ label: '脚' });
  await page
    .getByRole('combobox', { name: '器具', exact: true })
    .selectOption({ label: 'バーベル' });
  await expect(
    page.getByRole('option', { name: 'バーベル', exact: true }),
  ).toHaveAttribute('value', 'barbell');
  await page
    .getByRole('button', { name: '登録して記録に追加', exact: true })
    .click();
  await expectRoute(page, '/record');
  await expect(
    page.getByRole('heading', { name: CUSTOM_EXERCISE_NAME, exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: CUSTOM_EXERCISE_NAME })
      .locator('.workout-heading small'),
  ).toContainText('脚 · バーベル');
  await expect(page.locator('body')).not.toContainText(
    /barbell|bodyweight|smith_machine|YOUR TRAINING JOURNAL|WORKOUT LOG/,
  );
  await page.getByLabel('重量 kg', { exact: true }).fill('42.5');
  await page.getByLabel('回数', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'セット追加', exact: true }).click();
  await page.getByRole('button', { name: 'セット追加', exact: true }).click();

  const rows = page.locator('.set-row');

  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  await expect(page.getByLabel('重量 kg', { exact: true }).nth(2)).toHaveValue(
    '42.5',
  );
  await expect(page.getByLabel('回数', { exact: true }).nth(2)).toHaveValue(
    '10',
  );
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(rows).toHaveCount(3);
  await expect(page.getByLabel('重量 kg', { exact: true }).nth(0)).toHaveValue(
    '42.5',
  );
  await page.locator('.app-scroll').evaluate((el) => el.scrollTo(0, 0));
  const thirdRow = await rows.nth(2).boundingBox();

  expect(thirdRow).not.toBeNull();
  expect(thirdRow!.y + thirdRow!.height).toBeLessThanOrEqual(
    page.viewportSize()!.height,
  );
  await expectNoHorizontalScroll(page);
  await maybeScreenshot(page, {
    path: 'docs/mobile-record.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: '成果を見る' }).click();
  await expect(page.locator('.receipt-count strong')).toHaveText('3');
  await maybeScreenshot(page, {
    path: 'docs/mobile-session-summary.png',
    animations: 'disabled',
    fullPage: true,
  });
  await page.getByRole('button', { name: '記録に戻る', exact: true }).click();

  await page.getByRole('link', { name: '分析', exact: true }).click();
  await expect(page.locator('.history-chart')).toBeVisible();
  await expect(
    page.locator('.history-chart .recharts-surface').first(),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
  await maybeScreenshot(page, {
    path: 'docs/mobile-history.png',
    fullPage: true,
  });
});

test('通信失敗で入力が残り、再試行で保存できる', async ({ page, request }) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('42.5');
  await page.route('**/api/v1/mutations', (route) => route.abort());
  await page.getByLabel('重量 kg', { exact: true }).fill('47.5');
  await expect(page.locator('.status')).toHaveText('保存失敗');
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('47.5');
  await page.unroute('**/api/v1/mutations');
  await page.getByRole('button', { name: '再試行', exact: true }).click();
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('47.5');
});

test('通信失敗で端末に残った下書きを、開き直した画面で再開できる', async ({
  context,
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const weight = page.getByLabel('重量 kg', { exact: true });

  await expect(weight).toHaveValue('42.5');
  await page.route('**/api/v1/mutations', (route) => route.abort());
  await weight.fill('47.5');
  await expect(page.locator('.status')).toHaveText('保存失敗');
  await page.close();

  const reopened = await context.newPage();

  await reopened.goto('/record');
  const reopenedWeight = reopened.getByLabel('重量 kg', { exact: true });
  const resume = reopened.getByRole('button', { name: '下書きを再開' });

  await expect(reopenedWeight).toHaveValue('42.5');
  await resume.click();
  await expect(reopenedWeight).toHaveValue('47.5');
  await expect(reopened.locator('.status')).toHaveText('保存済み');
  await reopened.reload();
  await expect(reopenedWeight).toHaveValue('47.5');
  await expect(resume).toHaveCount(0);
});

test('空の記録から部位別の種目一覧を開き、選んだ種目だけ記録へ追加できる', async ({
  page,
  request,
}) => {
  await page.goto('/record');
  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await expectRoute(page, '/record/exercises');
  await expect(
    page.getByRole('heading', { name: '種目を選択', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const chest = page.getByRole('region', { name: '胸の種目', exact: true });

  await expect(chest).toBeVisible();
  await expect(
    page.getByRole('region', { name: '背中の種目', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: '脚の種目', exact: true }),
  ).toBeAttached();
  await expect(
    chest.getByRole('button', { name: 'ベンチプレス', exact: true }),
  ).toBeVisible();
  const before = (await readTestDatabase(request)).data;

  expect(before.exercises).toHaveLength(0);
  expect(before.workouts).toHaveLength(0);
  await expectNoHorizontalScroll(page);
  await maybeScreenshot(page, {
    path: 'docs/mobile-exercise-selection.png',
    fullPage: false,
  });
  await chest
    .getByRole('button', { name: 'ベンチプレス', exact: true })
    .click();
  await expectRoute(page, '/record');
  await expect(
    page.getByRole('heading', { name: 'ベンチプレス', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.status')).toHaveText('保存済み');
  // 自動保存の待機時間を過ぎても、閲覧だけでは書き込まない。
  await page.waitForTimeout(AUTOSAVE_OBSERVATION_MS);
  const after = (await readTestDatabase(request)).data;

  expect(after.exercises).toHaveLength(0);
  expect(after.workouts).toHaveLength(0);
  expect(after.sets).toHaveLength(0);
  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await expect(
    page.getByRole('button', { name: 'ベンチプレス', exact: true }),
  ).not.toContainText('入力途中');
  await expect(
    page.getByRole('button', { name: 'ベンチプレス', exact: true }),
  ).not.toContainText('完了');
  await page.getByRole('button', { name: 'ベンチプレス', exact: true }).click();
  await page.getByLabel('重量 kg', { exact: true }).fill('40');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await expect(
    page.getByRole('button', { name: 'ベンチプレス', exact: true }),
  ).toContainText('入力途中');
  await page.getByRole('button', { name: 'ベンチプレス', exact: true }).click();
  await page.getByLabel('回数', { exact: true }).fill('10');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await expect(
    page.getByRole('button', { name: 'ベンチプレス', exact: true }),
  ).toContainText('1セット完了');
  await page.goBack();
  await expectRoute(page, '/record');
  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await expectRoute(page, '/record/exercises');
  await page
    .getByRole('button', { name: '日別の記録に戻る', exact: true })
    .click();
  await expectRoute(page, '/record');
});

test('種目選択と部位からの新規登録が選択中の日付を引き継ぐ', async ({
  page,
  request,
}) => {
  const targetDate = '2026-10-15';

  await page.goto('/record');
  await page.getByLabel('記録日', { exact: true }).fill(targetDate);
  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await expectRoute(page, '/record/exercises');
  expect(new URL(page.url()).searchParams.get('date')).toBe(targetDate);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: '種目を選択', exact: true }),
  ).toBeVisible();
  const back = page.getByRole('region', { name: '背中の種目', exact: true });

  await back.getByRole('button', { name: '種目を追加', exact: true }).click();
  await expect(
    page.getByRole('combobox', { name: '部位', exact: true }),
  ).toHaveValue('背中');
  await page.getByLabel('種目名', { exact: true }).fill('自分用ローイング');
  await page
    .getByRole('combobox', { name: '器具', exact: true })
    .selectOption({ label: 'ケーブル' });
  await page
    .getByRole('button', { name: '登録して記録に追加', exact: true })
    .click();
  await expectRoute(page, '/record');
  await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(
    targetDate,
  );
  await expect(
    page.getByRole('heading', { name: '自分用ローイング', exact: true }),
  ).toBeVisible();
  await page.getByLabel('回数', { exact: true }).fill('8');
  await expect(page.locator('.status')).toHaveText('保存済み');
  const data = (await readTestDatabase(request)).data;

  expect(data.workouts.map((x) => x.local_date)).toEqual([targetDate]);
  expect(data.exercises[0]).toMatchObject({
    name: '自分用ローイング',
    muscle_group: '背中',
    equipment: 'cable',
  });
});

test('部位別一覧で検索とすべて表示を使える', async ({ page }) => {
  await page.goto(`/record/exercises?date=${localDate()}`);
  await expect(
    page.getByRole('heading', { name: '種目を選択', exact: true }),
  ).toBeVisible();
  const chest = page.getByRole('region', { name: '胸の種目', exact: true });
  const before = await chest.getByRole('button').count();

  await chest.getByRole('button', { name: /すべて表示/ }).click();
  const after = await chest.getByRole('button').count();

  expect(after).toBeGreaterThan(before);
  await page.getByLabel('種目検索', { exact: true }).fill('べんちぷれす');
  await expect(
    page.getByRole('button', { name: 'ベンチプレス', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: '脚の種目', exact: true }),
  ).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

test('最近使った種目とお気に入りをそれぞれ絞り込める', async ({
  page,
  request,
}) => {
  const data = recordedState();
  const favorite = 'お気に入りの脚種目';

  data.exercises.push({
    ...data.exercises[0],
    id: randomUUID(),
    name: favorite,
    is_favorite: true,
  });
  await replaceTestState(request, data);
  await page.goto(`/record/exercises?date=${localDate()}`);

  const mode = page.getByLabel('種目の表示', { exact: true });
  const legs = page.getByRole('region', { name: '脚の種目', exact: true });
  const used = legs.getByRole('button', { name: EXERCISE_NAME, exact: true });
  const saved = legs.getByRole('button', { name: favorite, exact: true });

  await expect(saved).toBeVisible();
  await mode.selectOption({ label: '最近使った種目' });
  await expect(used).toBeVisible();
  await expect(saved).toHaveCount(0);
  await expect(legs.getByText(/最終記録/)).toBeVisible();
  await mode.selectOption({ label: 'お気に入り' });
  await expect(saved).toBeVisible();
  await expect(used).toHaveCount(0);
});
test('先頭の小数点を入力でき、上限を超えた値が他の編集の保存を妨げない', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const weight = page.getByLabel('重量 kg', { exact: true });

  await expect(weight).toHaveValue('42.5');
  await weight.fill('.');
  await expect(weight).toHaveValue('.');
  await weight.fill('.5');
  await weight.press('Tab');
  await expect(weight).toHaveValue('0.5');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(weight).toHaveValue('0.5');

  await page
    .getByRole('button', { name: 'セット1の詳細', exact: true })
    .click();
  const rir = page.getByLabel('RIR 0〜10', { exact: true });

  await expect(rir).toHaveValue('');
  await rir.fill('11');
  await expect(
    page.getByRole('alert').filter({ hasText: '10以下' }),
  ).toBeVisible();
  await rir.press('Tab');
  await expect(rir).toHaveValue('');
  await expect(
    page.getByRole('alert').filter({ hasText: '10以下' }),
  ).not.toBeVisible();
  await page.getByRole('button', { name: '閉じる' }).click();
  await page.getByLabel('回数', { exact: true }).fill('12');
  await page.getByLabel('回数', { exact: true }).press('Tab');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(weight).toHaveValue('0.5');
  await expect(page.getByLabel('回数', { exact: true })).toHaveValue('12');
  await page
    .getByRole('button', { name: 'セット1の詳細', exact: true })
    .click();
  await expect(rir).toHaveValue('');
});

test('ホームで今日の実績と過去7日間合計を表示し、その日の記録へ移動できる', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await expect(page.locator('.home-completed')).toHaveText('0');
  await expect(
    page.getByRole('button', { name: '今日の種目を記録', exact: true }),
  ).toBeInViewport();

  // 当日未記録でも過去7日間の実績がカード数値とグラフに一致して表示される。
  const pastOnly = recordedState();
  const cardioExercise = {
    ...pastOnly.exercises[0],
    id: randomUUID(),
    name: 'エアロバイク',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
  };
  const cardioLink = {
    ...pastOnly.workout_exercises[0],
    id: randomUUID(),
    exercise_id: cardioExercise.id,
    order_index: 1,
  };

  pastOnly.workouts[0].local_date = shiftDate(localDate(), -2);
  pastOnly.exercises.push(cardioExercise);
  pastOnly.workout_exercises.push(cardioLink);
  pastOnly.sets.push({
    ...pastOnly.sets[0],
    id: randomUUID(),
    workout_exercise_id: cardioLink.id,
    weight_kg: null,
    reps: null,
    duration_seconds: 900,
    distance_km: 5,
  });
  await replaceTestState(request, pastOnly);
  await page.reload();
  await expect(page.locator('.home-completed')).toHaveText('0');
  await expect(page.locator('.home-volume-today')).toContainText('425');
  await expect(page.locator('.home-cardio-today')).toContainText('15:00');

  await replaceTestState(request, recordedState());
  await page.reload();
  await expect(page.locator('.home-completed')).toHaveText('1');
  await expect(page.locator('.home-volume-today')).toContainText('425');
  await expect(page.locator('.home-cardio-today')).toContainText('0:00');
  await expect(page.locator('.home-volume-today')).toBeInViewport();
  const primary = (await page.locator('.home-today').boundingBox())!;
  const secondary = (await page.locator('.home-volume-today').boundingBox())!;
  const recent = (await page.locator('.home-recent-section').boundingBox())!;

  expect(primary.y + primary.height).toBeLessThan(secondary.y);
  expect(secondary.y + secondary.height).toBeLessThan(recent.y);
  await page
    .getByRole('button', { name: '今日の記録を開く', exact: true })
    .click();
  await expectRoute(page, '/record');
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('42.5');
  await expectNoHorizontalScroll(page);
});

test('デスクトップ幅でも記録・履歴・分析を操作できる', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.goto('/record');
  await expect(
    page.getByRole('heading', { name: EXERCISE_NAME, exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('42.5');
  await expectNoHorizontalScroll(page, DESKTOP_VIEWPORT.width);
  await maybeScreenshot(page, {
    path: 'docs/desktop-record.png',
    fullPage: true,
  });
  await page.getByRole('link', { name: '分析', exact: true }).click();
  await expect(page.locator('.history-chart')).toBeVisible();
  await expect(
    page.locator('.history-chart .recharts-surface').first(),
  ).toBeVisible();
  await maybeScreenshot(page, {
    path: 'docs/desktop-history.png',
    fullPage: true,
  });
});

test('以前に保存された空セットを実施記録として表示せず、データ自体は保持する', async ({
  page,
  request,
}) => {
  const data = recordedState();

  data.sets[0].weight_kg = null;
  data.sets[0].reps = null;
  data.sets[0].is_completed = false;
  await replaceTestState(request, data);
  const original = await readTestDatabase(request);

  await page.goto(`/record/exercises?date=${localDate()}`);
  const exercise = page.getByRole('button', {
    name: EXERCISE_NAME,
    exact: true,
  });

  await expect(exercise).not.toContainText('完了');
  await expect(exercise).not.toContainText('入力途中');
  await page.getByRole('link', { name: '履歴', exact: true }).click();
  await expect(page.getByText('0日分', { exact: true })).toBeVisible();
  await expect(page.locator('.history-day')).toHaveCount(0);
  await page.getByRole('link', { name: 'ホーム', exact: true }).click();
  await expect(page.locator('.home-completed')).toHaveText('0');
  await expect(page.locator('.home-empty-recent')).toBeVisible();
  expect(await readTestDatabase(request)).toEqual(original);
});

test('チェックなしで記録・自己ベスト表示・保存され、必須値を消すと入力途中に戻る', async ({
  page,
  request,
}) => {
  const previous = recordedState();

  previous.workouts[0].local_date = '2026-10-01';
  await replaceTestState(request, previous);
  await page.goto('/record/exercises?date=2026-11-01');
  await page.getByRole('button', { name: EXERCISE_NAME, exact: true }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('重量 kg', { exact: true }).fill('50');
  await page.getByLabel('回数', { exact: true }).fill('10');
  await expect(page.locator('.exercise-best')).toContainText('過去最高重量');
  await page
    .getByRole('button', { name: 'セット1の詳細', exact: true })
    .click();
  await expect(page.getByRole('dialog').locator('.set-best')).toContainText(
    '＋7.5kg',
  );
  await page.getByRole('button', { name: '閉じる' }).click();
  await expect(page.locator('.status')).toHaveText('保存済み');
  let stored = (await readTestDatabase(request)).data;

  expect(stored.sets.filter((x) => x.is_completed)).toHaveLength(2);
  await page.reload();
  await expect(page.locator('.exercise-best')).toBeVisible();
  await page.getByLabel('回数', { exact: true }).fill('');
  await expect(page.locator('.status')).toHaveText('保存済み');
  stored = (await readTestDatabase(request)).data;
  expect(stored.sets.filter((x) => x.is_completed)).toHaveLength(1);
});

test('セット詳細を下から開き、保存・Escape・背景タップ・フォーカス復帰を確認する', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const trigger = page.getByRole('button', {
    name: 'セット1の詳細',
    exact: true,
  });

  await trigger.click();
  const sheet = page.getByRole('dialog');

  await expect(sheet).toBeVisible();
  await expect(page.getByRole('button', { name: '閉じる' })).toBeFocused();
  await sheet.getByLabel('セットメモ').fill('詳細パネルから保存');
  await sheet.getByLabel('RIR 0〜10', { exact: true }).fill('2');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await trigger.click();
  await expect(sheet.getByLabel('セットメモ')).toHaveValue(
    '詳細パネルから保存',
  );
  await expect(sheet.getByLabel('RIR 0〜10', { exact: true })).toHaveValue('2');
  const bounds = (await sheet.boundingBox())!;

  expect(bounds.y + bounds.height).toBeLessThanOrEqual(
    page.viewportSize()!.height,
  );
  await page.mouse.click(8, Math.max(1, bounds.y - 12));
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expectNoHorizontalScroll(page);
});

test('保存済みの応答を失っても再試行できる', async ({ page, request }) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const weight = page.getByLabel('重量 kg', { exact: true });

  await expect(weight).toHaveValue('42.5');
  await page.route(
    '**/api/v1/mutations',
    async (route) => {
      const response = await route.fetch();

      expect(response.ok()).toBeTruthy();
      await route.abort();
    },
    { times: 1 },
  );
  await weight.fill('47.5');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(weight).toHaveValue('47.5');
});

test('保存中の追加編集は最初の応答を受け取った後に保存する', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.clock.install();
  await page.goto('/record');
  const weight = page.getByLabel('重量 kg', { exact: true });

  await expect(weight).toHaveValue('42.5');
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let notify = () => {};
  const committed = new Promise<void>((resolve) => {
    notify = resolve;
  });
  let requests = 0;

  await page.route('**/api/v1/mutations', async (route) => {
    requests++;
    if (requests > 1) {
      await route.continue();

      return;
    }

    const response = await route.fetch();

    expect(response.ok()).toBeTruthy();
    notify();
    await gate;
    await route.fulfill({ response });
  });
  await weight.fill('47.5');
  await committed;
  try {
    await weight.fill('50');
    await page.clock.runFor(AUTOSAVE_OBSERVATION_MS);
    expect(requests).toBe(1);
  } finally {
    release();
  }

  await expect(page.locator('.status')).toHaveText('保存済み');
  expect(requests).toBe(2);
  await page.reload();
  await expect(weight).toHaveValue('50');
});

test('先行保存の応答前にタブを閉じても、その後の入力を下書きから再開できる', async ({
  context,
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const weight = page.getByLabel('重量 kg', { exact: true });

  await expect(weight).toHaveValue('42.5');
  let committed!: () => void;
  const saved = new Promise<void>((resolve) => {
    committed = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/api/v1/mutations', async (route) => {
    const response = await route.fetch();

    expect(response.ok()).toBeTruthy();
    committed();
    await gate;
  });

  try {
    await weight.fill('47.5');
    await saved;
    await weight.fill('50');
    await page.close();
  } finally {
    release();
  }

  const reopened = await context.newPage();

  await reopened.goto('/record');
  const reopenedWeight = reopened.getByLabel('重量 kg', { exact: true });

  await expect(reopenedWeight).toHaveValue('47.5');
  await reopened.getByRole('button', { name: '下書きを再開' }).click();
  await expect(reopenedWeight).toHaveValue('50');
  await expect(reopened.locator('.status')).toHaveText('保存済み');
  await reopened.reload();
  await expect(reopenedWeight).toHaveValue('50');
});

test('保存中の追加編集は最初の応答が消失しても保存する', async ({
  page,
  request,
}) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const weight = page.getByLabel('重量 kg', { exact: true });

  await expect(weight).toHaveValue('42.5');
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let notify = () => {};
  const committed = new Promise<void>((resolve) => {
    notify = resolve;
  });

  await page.route(
    '**/api/v1/mutations',
    async (route) => {
      const response = await route.fetch();

      expect(response.ok()).toBeTruthy();
      notify();
      await gate;
      await route.abort();
    },
    { times: 1 },
  );
  await weight.fill('47.5');
  await committed;
  try {
    await weight.fill('50');
  } finally {
    release();
  }

  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(weight).toHaveValue('50');
});

test('二つのタブで同じセットを編集すると古い入力を下書きに残す', async ({
  page,
  request,
  context,
}) => {
  await replaceTestState(request, recordedState());
  const other = await context.newPage();

  await Promise.all([page.goto('/record'), other.goto('/record')]);
  const first = page.getByLabel('重量 kg', { exact: true });
  const second = other.getByLabel('重量 kg', { exact: true });

  await expect(first).toHaveValue('42.5');
  await expect(second).toHaveValue('42.5');
  await first.fill('47.5');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await second.fill('50');
  await expect(other.locator('.status')).toHaveText('保存競合');
  await expect(second).toHaveValue('50');
  await page.reload();
  await expect(first).toHaveValue('47.5');
  await other.getByRole('button', { name: '最新の記録と比較' }).click();
  const conflictRegion = other.getByRole('region', { name: '保存競合の解決' });

  await expect(conflictRegion).toContainText('47.5kg');
  await expect(conflictRegion).toContainText('50kg');
  await expect(conflictRegion).not.toContainText('workout_exercise_id');
  await other.getByRole('button', { name: '自分の変更を再適用' }).click();
  await expect(other.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(first).toHaveValue('50');

  await first.fill('55');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await second.fill('60');
  await expect(other.locator('.status')).toHaveText('保存競合');
  await other.getByRole('button', { name: '最新の記録と比較' }).click();
  await other.getByRole('button', { name: 'サーバーの値を採用' }).click();
  await expect(second).toHaveValue('55');
  await expect(other.locator('.status')).toHaveText('保存済み');
});

test('追加したセットは再読み込み後も残る', async ({ page, request }) => {
  await replaceTestState(request, recordedState());
  await page.goto('/record');
  const weights = page.getByLabel('重量 kg', { exact: true });

  await expect(weights).toHaveCount(1);
  await page.getByRole('button', { name: 'セット追加', exact: true }).click();
  await weights.last().fill('50');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(weights).toHaveCount(2);
  await expect(weights.last()).toHaveValue('50');
});

test('最初と最後に同じ有酸素種目を別枠で追加でき、実施順と回数表示を維持する', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/record');
  await page.getByRole('button', { name: /最初の種目を追加/ }).click();
  await page.getByLabel('種目検索', { exact: true }).fill('エアロバイク');
  await page.getByRole('button', { name: 'エアロバイク', exact: true }).click();
  await expectRoute(page, '/record');

  const singleBike = page.getByRole('region', {
    name: 'エアロバイク',
    exact: true,
  });

  await expect(singleBike).not.toContainText('1回目');
  await singleBike.getByLabel('時間 分', { exact: true }).fill('5');
  await expect(page.locator('.status')).toHaveText('保存済み');

  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await page.getByRole('button', { name: 'ベンチプレス', exact: true }).click();
  const bench = page.getByRole('region', {
    name: 'ベンチプレス',
    exact: true,
  });

  await bench.getByLabel('重量 kg', { exact: true }).fill('60');
  await bench.getByLabel('回数', { exact: true }).fill('10');
  await expect(page.locator('.status')).toHaveText('保存済み');

  await page
    .getByRole('button', { name: '種目を追加', exact: true })
    .first()
    .click();
  await page.getByLabel('種目検索', { exact: true }).fill('エアロバイク');
  await page.getByRole('button', { name: 'エアロバイク', exact: true }).click();
  await expectRoute(page, '/record');

  const firstBike = page.getByRole('region', {
    name: 'エアロバイク（1回目）',
    exact: true,
  });
  const secondBike = page.getByRole('region', {
    name: 'エアロバイク（2回目）',
    exact: true,
  });

  await expect(page.locator('.workout-panel')).toHaveCount(3);
  await expect(firstBike).toContainText('1回目');
  await expect(bench).not.toContainText('1回目');
  await expect(secondBike).toContainText('2回目');
  await expect(firstBike.getByLabel('時間 分', { exact: true })).toHaveValue(
    '5',
  );
  await expect(secondBike.getByLabel('時間 分', { exact: true })).toHaveValue(
    '',
  );

  await secondBike.getByLabel('時間 分', { exact: true }).fill('15');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await expectNoHorizontalScroll(page, 320);

  await page.setViewportSize({ width: MOBILE_WIDTH, height: 844 });
  await expectNoHorizontalScroll(page, MOBILE_WIDTH);

  await page.getByRole('button', { name: /成果を見る/ }).click();
  const summaryRows = page.locator('.receipt-list > div');

  await expect(summaryRows).toHaveCount(3);
  await expect(summaryRows.nth(0)).toContainText('エアロバイク');
  await expect(summaryRows.nth(0)).toContainText('1回目');
  await expect(summaryRows.nth(0)).toContainText('5分');
  await expect(summaryRows.nth(1)).toContainText('ベンチプレス');
  await expect(summaryRows.nth(2)).toContainText('エアロバイク');
  await expect(summaryRows.nth(2)).toContainText('2回目');
  await expect(summaryRows.nth(2)).toContainText('15分');
  await page.getByRole('button', { name: '記録に戻る', exact: true }).click();

  await page.reload();
  await expect
    .poll(() =>
      page
        .locator('.workout-panel')
        .evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('aria-label')),
        ),
    )
    .toEqual([
      'エアロバイク（1回目）',
      'ベンチプレス',
      'エアロバイク（2回目）',
    ]);
  await expect(firstBike.getByLabel('時間 分', { exact: true })).toHaveValue(
    '5',
  );
  await expect(secondBike.getByLabel('時間 分', { exact: true })).toHaveValue(
    '15',
  );

  await page.goto('/history');
  const historySections = page.locator('.history-exercise');

  await expect(historySections).toHaveCount(3);
  await expect(historySections.nth(0)).toContainText('エアロバイク');
  await expect(historySections.nth(0)).toContainText('1回目');
  await expect(historySections.nth(0)).toContainText('5分0秒');
  await expect(historySections.nth(1)).toContainText('ベンチプレス');
  await expect(historySections.nth(1)).not.toContainText('1回目');
  await expect(historySections.nth(2)).toContainText('エアロバイク');
  await expect(historySections.nth(2)).toContainText('2回目');
  await expect(historySections.nth(2)).toContainText('15分0秒');
  await expectNoHorizontalScroll(page, MOBILE_WIDTH);
});

test('ブラウザからの複数種目の変更は失敗時に部分保存されない', async ({
  page,
  request,
}) => {
  const data = recordedState();

  await replaceTestState(request, data);
  await page.goto('/record');
  const first = { ...data.exercises[0], id: randomUUID(), name: '一括追加A' };
  const second = { ...first, id: randomUUID(), name: '一括追加B' };
  const linked = {
    ...data.workout_exercises[0],
    id: randomUUID(),
    order_index: 1,
  };
  const submit = (exerciseId: string) =>
    page.evaluate(
      async (changes) => {
        const response = await fetch('/api/v1/mutations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(changes),
        });

        return response.ok;
      },
      {
        mutation_id: randomUUID(),
        before: emptyState(),
        after: {
          ...emptyState(),
          exercises: [first, second],
          workout_exercises: [{ ...linked, exercise_id: exerciseId }],
        },
      },
    );
  const read = () => readTestDatabase(request);
  const before = await read();

  expect(await submit(randomUUID())).toBe(false);
  expect(await read()).toEqual(before);
  expect(await submit(second.id)).toBe(true);
  const saved = await read();

  expect(saved.revision).toBe(before.revision + 1);
  expect(saved.data.exercises).toEqual(expect.arrayContaining([first, second]));
  expect(saved.data.workout_exercises).toContainEqual({
    ...linked,
    exercise_id: second.id,
  });
});

test('前回値コピー・セット追加・前回の全セット追加でメモが消えず複製もされない', async ({
  page,
  request,
}) => {
  const data = recordedState();
  const [exercise] = data.exercises;
  const [todayWorkout] = data.workouts;
  const [todayLink] = data.workout_exercises;
  const [todaySet] = data.sets;
  const pastWorkout = {
    ...todayWorkout,
    id: randomUUID(),
    local_date: '2026-01-10',
  };
  const pastLink = {
    ...todayLink,
    id: randomUUID(),
    session_id: pastWorkout.id,
  };
  const pastSet = {
    ...todaySet,
    id: randomUUID(),
    workout_exercise_id: pastLink.id,
    set_index: 0,
    weight_kg: 60,
    reps: 8,
    notes: '前回のメモ',
  };

  todaySet.weight_kg = null;
  todaySet.reps = null;
  todaySet.is_completed = false;
  todaySet.notes = '当日のメモ';
  data.workouts.push(pastWorkout);
  data.workout_exercises.push(pastLink);
  data.sets.push(pastSet);
  await replaceTestState(request, data);

  await page.goto('/record');
  const firstRow = page.getByRole('group', { name: '1セット目', exact: true });

  await firstRow.locator('.previous-value').click();
  await expect(firstRow.getByLabel('重量 kg')).toHaveValue('60');
  await expect(firstRow.getByLabel('回数')).toHaveValue('8');
  await expect(page.locator('.set-note')).toHaveCount(1);
  await expect(page.locator('.set-note').first()).toContainText('当日のメモ');

  await page.getByRole('button', { name: 'セット追加', exact: true }).click();
  await expect(
    page.getByRole('group', { name: '2セット目', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.set-note')).toHaveCount(1);

  await page.getByRole('button', { name: '前回をコピー', exact: true }).click();
  await expect(
    page.getByRole('group', { name: '3セット目', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.set-note')).toHaveCount(1);

  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  const stored = (await readTestDatabase(request)).data;
  const todaySets = stored.sets
    .filter((set) => set.workout_exercise_id === todayLink.id)
    .sort((a, b) => a.set_index - b.set_index);

  expect(exercise.name).toBe(EXERCISE_NAME);
  expect(todaySets.map((set) => [set.weight_kg, set.reps, set.notes])).toEqual([
    [60, 8, '当日のメモ'],
    [60, 8, ''],
    [60, 8, ''],
  ]);
});

test('lbs表示でセット詳細の前回比がlbsになり、変更した休憩秒数が再読み込み後も残る', async ({
  page,
  request,
}) => {
  const data = recordedState();
  const [todayWorkout] = data.workouts;
  const [todayLink] = data.workout_exercises;
  const [todaySet] = data.sets;
  const pastWorkout = {
    ...todayWorkout,
    id: randomUUID(),
    local_date: '2026-01-10',
  };
  const pastLink = {
    ...todayLink,
    id: randomUUID(),
    session_id: pastWorkout.id,
  };
  const pastSet = {
    ...todaySet,
    id: randomUUID(),
    workout_exercise_id: pastLink.id,
    weight_kg: 40,
    reps: 10,
  };

  data.workouts.push(pastWorkout);
  data.workout_exercises.push(pastLink);
  data.sets.push(pastSet);
  await replaceTestState(request, data);

  await page.goto('/record');
  await page
    .locator('.unit-switch')
    .getByRole('button', { name: 'lbs', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'セット1の詳細', exact: true })
    .click();
  await expect(page.locator('.set-result')).toContainText('前回より ＋5.51lbs');
  await page.keyboard.press('Escape');

  const timer = page.getByRole('region', { name: '休憩タイマー', exact: true });

  await timer.getByRole('button', { name: '休憩時間を編集 3:00' }).click();
  await page
    .getByRole('dialog', { name: '休憩時間の設定' })
    .getByRole('button', { name: '2:00', exact: true })
    .click();
  await expect(
    timer.getByRole('button', { name: '休憩時間を編集 2:00' }),
  ).toBeVisible();

  await page.reload();
  await expect(
    timer.getByRole('button', { name: '休憩時間を編集 2:00' }),
  ).toBeVisible();
});

test('種目削除・日別記録削除・下書き破棄が確認なしで一発実行でき、物理削除後に元に戻すで復元できる', async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const data = recordedState();
  const [bench] = data.exercises;
  const rowExercise = {
    ...bench,
    id: randomUUID(),
    name: 'ダンベルロウ',
    muscle_group: '背中',
    equipment: 'dumbbell' as const,
  };
  const workout = data.workouts[0];
  const benchLink = data.workout_exercises[0];
  const rowLink = {
    ...benchLink,
    id: randomUUID(),
    exercise_id: rowExercise.id,
    order_index: 1,
    notes: '',
  };
  const rowSet = {
    ...data.sets[0],
    id: randomUUID(),
    workout_exercise_id: rowLink.id,
    set_index: 0,
    weight_kg: 24,
    reps: 10,
    is_completed: true,
  };

  workout.notes = 'メモも復元する';
  data.exercises.push(rowExercise);
  data.workout_exercises.push(rowLink);
  data.sets.push(rowSet);
  data.settings[`superset:${workout.id}`] = JSON.stringify([
    [benchLink.id, rowLink.id],
  ]);

  await replaceTestState(request, data);
  await page.setViewportSize({ width: 320, height: 667 });
  await page.goto('/record');

  // 1. 種目を削除（確認ダイアログなしで即座に物理削除 → 元に戻すで種目・セット・スーパーセットを復元）
  const squatPanel = page.getByRole('region', { name: EXERCISE_NAME });

  await squatPanel
    .getByRole('button', { name: `${EXERCISE_NAME}の操作` })
    .click();
  await page.getByRole('button', { name: '種目を削除', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(squatPanel).toHaveCount(0);
  await expect(page.locator('.status')).toHaveText('保存済み');

  const afterExerciseDelete = (await readTestDatabase(request)).data;

  expect(afterExerciseDelete.workout_exercises.map(({ id }) => id)).toEqual([
    rowLink.id,
  ]);

  const undoExerciseButton = page.getByRole('button', {
    name: '元に戻す',
    exact: true,
  });

  await expect(undoExerciseButton).toBeVisible();
  const undoBox = (await undoExerciseButton.boundingBox())!;
  const undoHit = await page.evaluate(
    ({ x, y }) => {
      const target = document.elementFromPoint(x, y);

      return target?.textContent?.trim() ?? '';
    },
    { x: undoBox.x + undoBox.width / 2, y: undoBox.y + undoBox.height / 2 },
  );

  expect(undoHit).toBe('元に戻す');
  await undoExerciseButton.click();
  await expect(squatPanel).toBeVisible();
  await expect(
    page.getByRole('group', {
      name: new RegExp(`スーパーセット：${EXERCISE_NAME}・ダンベルロウ`),
    }),
  ).toBeVisible();
  await expect(page.locator('.status')).toHaveText('保存済み');

  await page.reload();
  await expect(squatPanel).toBeVisible();
  await expect(
    page.getByRole('group', {
      name: new RegExp(`スーパーセット：${EXERCISE_NAME}・ダンベルロウ`),
    }),
  ).toBeVisible();

  // 2. この日の記録を削除（確認なしで物理削除 → 元に戻すでメモ・種目・セットを復元 → 再削除で永続化）
  await page.getByRole('button', { name: 'この日の操作' }).click();
  await page
    .getByRole('button', { name: 'この日の記録を削除', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(squatPanel).toHaveCount(0);
  await expect(page.locator('.status')).toHaveText('保存済み');

  const afterWorkoutDelete = (await readTestDatabase(request)).data;

  expect(afterWorkoutDelete.workouts).toHaveLength(0);
  expect(afterWorkoutDelete.workout_exercises).toHaveLength(0);
  expect(afterWorkoutDelete.sets).toHaveLength(0);

  await page.getByRole('button', { name: '元に戻す', exact: true }).click();
  await expect(squatPanel).toBeVisible();
  await expect(page.locator('.status')).toHaveText('保存済み');

  await page.reload();
  await expect(squatPanel).toBeVisible();
  const afterWorkoutUndo = (await readTestDatabase(request)).data;

  expect(afterWorkoutUndo.workouts).toHaveLength(1);
  expect(afterWorkoutUndo.workouts[0].notes).toBe('メモも復元する');

  await page.getByRole('button', { name: 'この日の操作' }).click();
  await page
    .getByRole('button', { name: 'この日の記録を削除', exact: true })
    .click();
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(squatPanel).toHaveCount(0);

  // 3. 下書きを破棄（確認なしでlocalStorageから物理削除 → 元に戻すで復元）
  const draftKey = 'workout-log-draft:2026-11-01T00:00:00.000Z:undo-test';

  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({ version: 3, updatedAt: 1 }));
  }, draftKey);
  await page.reload();

  const discardButton = page.getByRole('button', {
    name: '破棄',
    exact: true,
  });

  await expect(discardButton).toBeVisible();
  await discardButton.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(discardButton).toHaveCount(0);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), draftKey),
  ).toBeNull();

  await page.getByRole('button', { name: '元に戻す', exact: true }).click();
  await expect(discardButton).toBeVisible();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), draftKey),
  ).not.toBeNull();
});
