import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from './fixtures';
import { localDate, shiftDate } from '../../shared/domain';
import type { AppState } from '../../shared/schemas';
import { emptyState } from '../../shared/state';
import { replaceTestDatabase } from './helpers';

const MOBILE_WIDTH = 390;

function twoExerciseState(): AppState {
  const data = emptyState();
  const timestamp = new Date().toISOString();
  const identity = () => ({
    id: randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });
  const bench = {
    ...identity(),
    name: 'ベンチプレス',
    muscle_group: '胸',
    equipment: 'barbell' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const row = {
    ...identity(),
    name: 'ダンベルロウ',
    muscle_group: '背中',
    equipment: 'dumbbell' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const workout = { ...identity(), local_date: localDate(), notes: '' };
  const benchLink = {
    ...identity(),
    session_id: workout.id,
    exercise_id: bench.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };
  const rowLink = {
    ...identity(),
    session_id: workout.id,
    exercise_id: row.id,
    order_index: 1,
    rest_seconds: 180,
    notes: '',
  };

  data.exercises.push(bench, row);
  data.workouts.push(workout);
  data.workout_exercises.push(benchLink, rowLink);
  data.sets.push(
    {
      ...identity(),
      workout_exercise_id: benchLink.id,
      set_index: 0,
      weight_kg: 60,
      reps: null,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: false,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
    },
    {
      ...identity(),
      workout_exercise_id: rowLink.id,
      set_index: 0,
      weight_kg: 20,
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
    },
  );

  return data;
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}

test.beforeEach(async ({ request }) => {
  await replaceTestDatabase(request, emptyState());
});

test('クイック調整バーとプレート計算が320px/390pxで崩れず永続化する', async ({
  page,
  request,
}) => {
  await replaceTestDatabase(request, twoExerciseState());
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/record');

  const benchPanel = page.getByRole('region', { name: 'ベンチプレス' });
  const adjustBar = benchPanel.getByRole('group', {
    name: 'セット1のクイック調整',
  });

  await expect(adjustBar).toBeVisible();
  await expectNoHorizontalScroll(page, 320);

  await adjustBar.getByRole('button', { name: '+2.5kg' }).click();
  await adjustBar.getByRole('button', { name: '+1レップ' }).click();
  await expect(benchPanel.getByLabel('重量 kg')).toHaveValue('62.5');
  await expect(benchPanel.getByLabel('回数')).toHaveValue('1');

  await adjustBar.getByRole('button', { name: 'プレート' }).click();
  const dialog = page.getByRole('dialog', { name: 'プレート計算' });

  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('20kg × 1');
  await dialog.getByRole('button', { name: '15 kg', exact: true }).click();
  await dialog.getByRole('button', { name: '20 kg', exact: true }).click();
  await dialog.getByRole('button', { name: '+2.5' }).click();
  await dialog
    .getByRole('button', { name: /この重量を入力（67\.5 kg）/ })
    .click();
  await expect(benchPanel.getByLabel('重量 kg')).toHaveValue('67.5');

  // 重量入力欄でEnterを押すと回数入力欄へフォーカスが移る
  const weightInput = benchPanel.getByLabel('重量 kg');
  const repsInput = benchPanel.getByLabel('回数');

  await weightInput.focus();
  await weightInput.press('Enter');
  await expect(repsInput).toBeFocused();

  await expect(page.getByRole('status').first()).toContainText('保存済み');
  await page.reload();
  await expect(
    page.getByRole('region', { name: 'ベンチプレス' }).getByLabel('重量 kg'),
  ).toHaveValue('67.5');
  await page.setViewportSize({ width: MOBILE_WIDTH, height: 844 });
  await expectNoHorizontalScroll(page, MOBILE_WIDTH);
});

test('種目別の休憩時間記憶・自動開始・スーパーセット・テンプレート保存と適用が動作する', async ({
  page,
  request,
}) => {
  await replaceTestDatabase(request, twoExerciseState());
  await page.setViewportSize({ width: MOBILE_WIDTH, height: 844 });
  await page.goto('/record');

  const timerRegion = page.getByRole('region', { name: '休憩タイマー' });

  await timerRegion.getByRole('button', { name: /休憩時間を編集/ }).click();
  const timerDialog = page.getByRole('dialog', { name: '休憩時間の設定' });

  await expect(timerDialog).toContainText('ベンチプレス');
  await timerDialog.getByLabel(/セット完了時に自動開始/).check();
  await timerDialog.getByRole('button', { name: '1:00' }).click();
  await expect(timerRegion).toContainText('1:00');

  const benchPanel = page.getByRole('region', { name: 'ベンチプレス' });

  await benchPanel.getByLabel('回数').fill('8');
  await expect(timerRegion).toHaveAttribute('data-running', 'true');
  await timerRegion
    .getByRole('button', { name: '休憩タイマーをリセット' })
    .click();

  await benchPanel.getByLabel('ベンチプレスの操作').click();
  const deleteExerciseButton = page.getByRole('button', {
    name: '種目を削除',
    exact: true,
  });

  await expect(deleteExerciseButton).toBeVisible();
  await expect(deleteExerciseButton).toHaveCSS('white-space', 'nowrap');
  await page.getByRole('button', { name: '種目メモを編集' }).click();
  const noteDialog = page.getByRole('dialog', { name: 'ベンチプレスのメモ' });

  await noteDialog.getByLabel('種目メモ').fill('ボトムで1秒静止');
  await noteDialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(benchPanel).toContainText('ボトムで1秒静止');

  await benchPanel.getByLabel('ベンチプレスの操作').click();
  await page.getByRole('button', { name: '次の種目とスーパーセット' }).click();
  await expect(
    page.getByRole('group', {
      name: /スーパーセット：ベンチプレス・ダンベルロウ/,
    }),
  ).toBeVisible();

  await page.getByLabel('この日の操作').click();
  await page.getByRole('button', { name: 'テンプレートとして保存' }).click();
  const saveDialog = page.getByRole('dialog', {
    name: 'テンプレートとして保存',
  });

  await saveDialog.getByLabel('テンプレート名').fill('上半身ルーティン');
  await saveDialog.getByRole('button', { name: 'テンプレートを保存' }).click();
  await expect(page.getByRole('status').first()).toContainText('保存済み');

  await page.reload();
  await expect(
    page.getByRole('group', {
      name: /スーパーセット：ベンチプレス・ダンベルロウ/,
    }),
  ).toBeVisible();

  await page.getByRole('button', { name: '翌日' }).click();
  await page.getByRole('button', { name: '上半身ルーティン' }).click();
  await expect(
    page.getByRole('region', { name: 'ベンチプレス' }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'ダンベルロウ' }),
  ).toBeVisible();
  await expect(timerRegion).toContainText('1:00');
});

test('メニュー表の自由タブ・全体メモ・記録画面の目標ガイド連携が動作する', async ({
  page,
  request,
}) => {
  const data = twoExerciseState();
  const [bench, row] = data.exercises;
  const timestamp = new Date().toISOString();
  const templateAId = randomUUID();
  const templateBId = randomUUID();

  data.workouts = [];
  data.workout_exercises = [];
  data.sets = [];
  data.workout_templates.push(
    {
      id: templateAId,
      name: '胸・三頭',
      description: '',
      created_at: timestamp,
      updated_at: timestamp,
    },
    {
      id: templateBId,
      name: '背中・二頭',
      description: '',
      created_at: timestamp,
      updated_at: timestamp,
    },
  );
  data.template_exercises.push(
    {
      id: randomUUID(),
      template_id: templateAId,
      exercise_id: bench.id,
      order_index: 0,
      target_sets: 3,
      target_reps: 8,
      notes: 'トップ 47.5kg×6〜8回 / バックオフ 42.5kg×8〜12回',
    },
    {
      id: randomUUID(),
      template_id: templateBId,
      exercise_id: row.id,
      order_index: 0,
      target_sets: 3,
      target_reps: 10,
      notes: '20kg×10回・休憩90秒',
    },
  );
  await replaceTestDatabase(request, data);

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');

  const menuBoard = page.getByRole('region', { name: 'メニュー表' });

  await expect(menuBoard).toBeVisible();
  await expect(menuBoard).toContainText(
    'トップ 47.5kg×6〜8回 / バックオフ 42.5kg×8〜12回',
  );
  await expectNoHorizontalScroll(page, 320);

  const tablistRect = await menuBoard
    .getByRole('tablist', { name: 'トレーニングメニュー' })
    .boundingBox();
  const activeTabRect = await menuBoard
    .getByRole('tab', { name: '胸・三頭' })
    .boundingBox();

  expect(tablistRect).not.toBeNull();
  expect(activeTabRect).not.toBeNull();
  if (tablistRect && activeTabRect) {
    // 選択中タブの ring-1 / shadow-xs が overflow-x-auto の上下左右端で見切れないこと
    expect(activeTabRect.y - tablistRect.y).toBeGreaterThanOrEqual(2);
    expect(
      tablistRect.y +
        tablistRect.height -
        (activeTabRect.y + activeTabRect.height),
    ).toBeGreaterThanOrEqual(2);
    expect(activeTabRect.x - tablistRect.x).toBeGreaterThanOrEqual(2);
  }

  await menuBoard.getByRole('tab', { name: '背中・二頭' }).click();
  await expect(menuBoard).toContainText('20kg×10回・休憩90秒');

  await menuBoard
    .getByRole('button', { name: '＋ スケジュール・方針メモを追加' })
    .click();
  await menuBoard
    .getByLabel('見出し（任意）')
    .fill('今月のスケジュールと回し方');
  await menuBoard
    .getByLabel('全体メモ・スケジュール')
    .fill('週3回でローテーション');
  await menuBoard.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByRole('status').first()).toContainText('保存済み');

  await page.reload();
  await expect(page.getByRole('region', { name: 'メニュー表' })).toContainText(
    '今月のスケジュールと回し方',
  );

  await page
    .getByRole('region', { name: 'メニュー表' })
    .getByRole('button', { name: 'このメニューを今日に適用' })
    .click();
  await expect(
    page.getByRole('region', { name: 'ベンチプレス' }),
  ).toContainText('トップ 47.5kg×6〜8回 / バックオフ 42.5kg×8〜12回');

  await page.getByRole('button', { name: 'メニュー表を開く' }).click();
  const sheet = page.getByRole('dialog', { name: 'メニュー表' });

  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('今月のスケジュールと回し方');
});

test('種目の固定セッティングメモ・PR拡張バッジ・分析用JSONコピーが動作し永続化する', async ({
  page,
  request,
}) => {
  const data = emptyState();
  const timestamp = new Date().toISOString();
  const id = () => ({
    id: randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });
  const today = localDate();
  const prevDate = new Date(`${today}T12:00:00`);

  prevDate.setDate(prevDate.getDate() - 3);
  const previousDay = localDate(prevDate);

  const bench = {
    ...id(),
    name: 'ベンチプレス',
    muscle_group: '胸',
    equipment: 'barbell' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: true,
    is_archived: false,
    setting_note: 'セーフティ高さ3',
  };
  const prevWorkout = { ...id(), local_date: previousDay, notes: '' };
  const prevLink = {
    ...id(),
    session_id: prevWorkout.id,
    exercise_id: bench.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };
  const todayWorkout = { ...id(), local_date: today, notes: '' };
  const todayLink = {
    ...id(),
    session_id: todayWorkout.id,
    exercise_id: bench.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };

  data.exercises.push(bench);
  data.workouts.push(prevWorkout, todayWorkout);
  data.workout_exercises.push(prevLink, todayLink);
  data.sets.push(
    {
      ...id(),
      workout_exercise_id: prevLink.id,
      set_index: 0,
      weight_kg: 60,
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
    },
    {
      ...id(),
      workout_exercise_id: todayLink.id,
      set_index: 0,
      weight_kg: 60,
      reps: 12,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
    },
  );
  await replaceTestDatabase(request, data);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/record?date=${today}`);

  const panel = page.getByRole('region', { name: 'ベンチプレス' });

  // 1. 固定セッティングメモと PR 拡張（推定1RM更新・同重量最多回数）が表示される
  await expect(panel).toContainText('セーフティ高さ3');
  await expect(panel).toContainText('★ 推定1RM更新 · 同重量最多回数');
  await expect(panel).toContainText('★PR');
  await expectNoHorizontalScroll(page, 390);

  // 2. 記録画面からセッティングメモを編集し、再読み込み後も保持される
  await panel.locator('.exercise-setting-note').click();
  const noteSheet = page.getByRole('dialog', { name: 'ベンチプレスのメモ' });

  await noteSheet
    .getByLabel('セッティングメモ')
    .fill('セーフティ高さ4・81cmライン');
  await noteSheet.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('status').first()).toContainText('保存済み');

  await page.reload();
  await expect(
    page.getByRole('region', { name: 'ベンチプレス' }),
  ).toContainText('セーフティ高さ4・81cmライン');

  // 3. 成果サマリーにも拡張 PR が表示される
  await page.getByRole('button', { name: '成果を見る' }).click();
  await expect(page.locator('.session-receipt')).toContainText(
    '★ 推定1RM更新 · 同重量最多回数',
  );

  // 4. 設定画面の分析用JSONシートでプリセットとコピーが動作する
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (
            window as unknown as { __copiedAnalysis?: string }
          ).__copiedAnalysis = text;
        },
      },
    });
  });
  await page.goto('/settings');
  await page.getByRole('button', { name: '分析用JSONを書き出す' }).click();
  const exportSheet = page.getByRole('dialog', { name: '分析用JSON' });

  await expect(exportSheet).toBeVisible();
  await exportSheet.getByRole('button', { name: '直近4週' }).click();
  await expect(exportSheet.getByLabel('開始日')).not.toHaveValue('');
  await expect(exportSheet.getByLabel('終了日')).toHaveValue(today);

  await exportSheet.getByRole('button', { name: '分析用JSONをコピー' }).click();
  await expect(exportSheet).toContainText('コピー済み');

  const copied = await page.evaluate(
    () => (window as unknown as { __copiedAnalysis?: string }).__copiedAnalysis,
  );

  expect(copied).toBeDefined();
  const parsed = JSON.parse(copied ?? '') as {
    format?: string;
    exercise_catalog?: Array<{ setting_note?: string }>;
  };

  expect(parsed.format).toBe('workout-log-analysis');
  expect(parsed.exercise_catalog?.[0]?.setting_note).toBe(
    'セーフティ高さ4・81cmライン',
  );

  // 5. 上限（256 KiB）を超える分析用JSONはクリップボードへ書かずエラーと代替手段を案内する
  await page.evaluate(() => {
    (window as unknown as { __copiedAnalysis?: string }).__copiedAnalysis =
      undefined;
  });
  await page.route('**/api/v1/export/analysis.json*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ payload: 'x'.repeat(256 * 1024 + 1) }),
    });
  });
  await exportSheet.getByRole('button', { name: '全期間' }).click();
  await exportSheet.getByRole('button', { name: '分析用JSONをコピー' }).click();
  await expect(exportSheet.getByRole('alert')).toContainText('上限 256 KiB');
  await expect(exportSheet.getByRole('alert')).toContainText(
    '分析用JSONを書き出す',
  );
  const copiedWhenOversized = await page.evaluate(
    () => (window as unknown as { __copiedAnalysis?: string }).__copiedAnalysis,
  );

  expect(copiedWhenOversized).toBeUndefined();
});

test('種目差し替え・直近履歴シート・ウォームアップ生成・履歴メモ検索と今日複製・部位別最終実施日が動作する', async ({
  page,
  request,
}) => {
  const data = twoExerciseState();
  const [bench, row] = data.exercises;
  const today = localDate();
  const pastDate = shiftDate(today, -3);
  const timestamp = new Date().toISOString();
  const pastWorkoutId = randomUUID();
  const pastLinkId = randomUUID();
  const pastSetId = randomUUID();

  data.workouts = [
    {
      id: pastWorkoutId,
      local_date: pastDate,
      notes: '肩のウォームアップ入念',
      created_at: timestamp,
      updated_at: timestamp,
    },
  ];
  data.workout_exercises = [
    {
      id: pastLinkId,
      session_id: pastWorkoutId,
      exercise_id: bench.id,
      order_index: 0,
      rest_seconds: 180,
      notes: 'フォーム重視',
      created_at: timestamp,
      updated_at: timestamp,
    },
  ];
  data.sets = [
    {
      id: pastSetId,
      workout_exercise_id: pastLinkId,
      set_index: 0,
      weight_kg: 100,
      reps: 5,
      assistance_kg: null,
      rir: 2,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: 'ベルト着用',
      created_at: timestamp,
      updated_at: timestamp,
    },
  ];
  await replaceTestDatabase(request, data);

  await page.setViewportSize({ width: 390, height: 844 });

  // 1. ホーム画面で部位別の最終実施日（3日前）が表示される
  await page.goto('/');
  const recoverySection = page.getByRole('region', {
    name: '部位別の最終実施日',
  });

  await expect(recoverySection).toBeVisible();
  await expect(recoverySection).toContainText('胸');
  await expect(recoverySection).toContainText('3日前');
  await expectNoHorizontalScroll(page, 390);

  // 2. 履歴画面でメモキーワード検索し、過去日の構成を今日にコピーする
  await page.goto('/history');
  await page.getByText('絞り込み').click();
  await page.getByLabel('メモをキーワード検索').fill('ベルト着用');
  await expect(page.getByText('フォーム重視')).toBeVisible();

  await page.getByLabel(`${pastDate}の操作`).click();
  await page.getByRole('button', { name: 'この構成で今日記録する' }).click();
  await expect(page).toHaveURL(/\/record/);

  // 3. 記録画面でウォームアップ追加・直近履歴シート・別種目への差し替えを行う
  const benchPanel = page.getByRole('region', { name: 'ベンチプレス' });

  await expect(benchPanel).toBeVisible();
  await benchPanel.getByLabel('ベンチプレスの操作').click();
  await page
    .getByRole('button', { name: /ウォームアップを追加（3セット）/ })
    .click();
  await expect(benchPanel.locator('.set-row')).toHaveCount(4);

  await benchPanel.getByLabel('ベンチプレスの操作').click();
  await page.getByRole('button', { name: '過去の履歴を見る' }).click();
  const historyDialog = page.getByRole('dialog', {
    name: 'ベンチプレスの履歴',
  });

  await expect(historyDialog).toBeVisible();
  await expect(historyDialog).toContainText('ベルト着用');
  await historyDialog.getByRole('button', { name: '閉じる' }).click();

  await benchPanel.getByLabel('ベンチプレスの操作').click();
  await page.getByRole('button', { name: '別の種目に差し替え' }).click();
  const swapDialog = page.getByRole('dialog', {
    name: 'ベンチプレスを差し替え',
  });

  await expect(swapDialog).toBeVisible();
  await swapDialog.getByRole('button', { name: 'すべて' }).click();
  await swapDialog.getByRole('button', { name: new RegExp(row.name) }).click();
  await expect(page.getByRole('region', { name: row.name })).toBeVisible();
  await expect(page.getByRole('status').first()).toContainText('保存済み');
});
