import { test, expect, type APIRequestContext } from './fixtures';
import { readFile } from 'node:fs/promises';
import type { Static } from '@sinclair/typebox';
import { decodeAnalysisSet } from '../helpers/analysisExport';
import { fixture } from '../helpers/fixture';
import type { AnalysisExport } from '../../shared/analysisExport';
import type { AppState, Backup } from '../../shared/schemas';
import { emptyState } from '../../shared/state';
import { APPLICATION_VERSION } from '../../backend/version';
import {
  assertButtonUnclippedAndTappable,
  readTestDatabase,
  replaceTestDatabase,
} from './helpers';

test.use({ hasTouch: true });

async function replace(request: APIRequestContext, data: AppState) {
  await replaceTestDatabase(request, data);
}

test.beforeEach(async ({ request }) => replace(request, emptyState()));

test('記録日を変更して保存・再読込し、記録のある日への統合も確認する', async ({
  page,
  request,
}) => {
  const data = fixture();

  await replace(request, data);
  await page.goto('/record?date=2026-11-01');
  await page.getByLabel('この日の操作').click();
  await page.getByRole('button', { name: '記録日を変更', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '2026-11-02', exact: true })
    .click();
  await page.getByRole('button', { name: 'この日へ移動', exact: true }).click();
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(
    '2026-11-02',
  );
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('42.5');
  const stored = (await readTestDatabase(request)).data;

  expect(stored.workouts[0].local_date).toBe('2026-11-02');
  expect(stored.sets[0].id).toBe(data.sets[0].id);
  stored.workouts.push({
    ...stored.workouts[0],
    id: crypto.randomUUID(),
    local_date: '2026-11-03',
    notes: '統合先',
  });
  await replace(request, stored);
  await page.reload();
  await page.getByLabel('この日の操作').click();
  await page.getByRole('button', { name: '記録日を変更', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '2026-11-03', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toContainText(
    '移動先に記録があります',
  );
  await page
    .getByRole('button', { name: '既存の記録と統合して移動', exact: true })
    .click();
  await expect(page.locator('.status')).toHaveText('保存済み');
  await page.reload();
  await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(
    '2026-11-03',
  );
  await expect(page.getByLabel('重量 kg', { exact: true })).toHaveValue('42.5');
  const merged = (await readTestDatabase(request)).data;

  expect(merged.workouts).toHaveLength(1);
  expect(merged.workouts[0].notes).toContain('統合先');
});

test('復元エラーは操作の直下に表示し、別ファイルで回復できる', async ({
  page,
  request,
}) => {
  await replace(request, fixture());
  const backupBody = await (
    await request.get('/api/v1/export/backup.json')
  ).body();

  await page.goto('/settings');
  await expect(
    page.getByText(APPLICATION_VERSION, { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: /バックアップから復元/ }).click();
  const dialog = page.getByRole('dialog');

  await dialog.getByLabel('復元するファイル', { exact: true }).setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  });
  const alert = dialog.getByRole('alert');

  await expect(
    dialog.locator('.import-panel').getByRole('alert'),
  ).toBeVisible();
  await expect(alert).toBeInViewport();
  await expect(
    dialog.getByRole('button', { name: '再試行', exact: true }),
  ).toHaveCount(0);
  await dialog.getByLabel('復元するファイル', { exact: true }).setInputFiles({
    name: 'valid-backup.json',
    mimeType: 'application/json',
    buffer: backupBody,
  });
  await expect(
    dialog.getByRole('heading', { name: '取り込み内容の確認' }),
  ).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test('期間指定のJSONを分析でき、全期間のバックアップだけを復元できる', async ({
  page,
  request,
}) => {
  const original = fixture();
  const [exercise] = original.exercises;
  const [entry] = original.workout_exercises;
  const [set] = original.sets;
  const assisted = {
    ...exercise,
    id: crypto.randomUUID(),
    name: 'アシスト懸垂',
    muscle_group: '背中',
    equipment: 'assisted' as const,
    uses_assistance: true,
  };
  const cardio = {
    ...exercise,
    id: crypto.randomUUID(),
    name: 'ランニング',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
  };
  const assistedEntry = {
    ...entry,
    id: crypto.randomUUID(),
    exercise_id: assisted.id,
    order_index: 1,
  };
  const cardioEntry = {
    ...entry,
    id: crypto.randomUUID(),
    exercise_id: cardio.id,
    order_index: 2,
  };

  original.exercises.push(assisted, cardio);
  original.workout_exercises.push(assistedEntry, cardioEntry);
  original.sets.push(
    {
      ...set,
      id: crypto.randomUUID(),
      set_index: 1,
      weight_kg: 0,
      reps: null,
      rir: 0,
      set_type: 'warmup',
      is_completed: false,
      notes: '',
    },
    {
      ...set,
      id: crypto.randomUUID(),
      workout_exercise_id: assistedEntry.id,
      weight_kg: null,
      assistance_kg: 20,
    },
    {
      ...set,
      id: crypto.randomUUID(),
      workout_exercise_id: cardioEntry.id,
      weight_kg: null,
      reps: null,
      rir: null,
      duration_seconds: 900,
      distance_km: 2.5,
      incline_value: 3,
      incline_unit: 'degrees',
    },
  );

  const outsidePeriod = fixture();

  outsidePeriod.workouts[0].local_date = '2026-11-03';
  const fullState = {
    ...original,
    workouts: [...original.workouts, ...outsidePeriod.workouts],
    exercises: [...original.exercises, ...outsidePeriod.exercises],
    workout_exercises: [
      ...original.workout_exercises,
      ...outsidePeriod.workout_exercises,
    ],
    sets: [...original.sets, ...outsidePeriod.sets],
  };

  await replace(request, fullState);
  const saved = (await readTestDatabase(request)).data;

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/settings');
  expect(
    await page.locator('html').evaluate((element) => element.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: /分析用JSONを書き出す/ }).tap();
  const analysisDialog = page.getByRole('dialog');
  const start = analysisDialog.getByLabel('開始日', { exact: true });
  const end = analysisDialog.getByLabel('終了日', { exact: true });
  const analysisButton = analysisDialog.getByRole('button', {
    name: '分析用JSONを書き出す',
    exact: true,
  });

  await start.fill('2026-11-01');
  await end.fill('2026-10-31');
  await expect(analysisButton).toBeDisabled();
  await end.fill('2026-11-01');
  const [analysisDownload] = await Promise.all([
    page.waitForEvent('download'),
    analysisButton.tap(),
  ]);

  expect(analysisDownload.suggestedFilename()).toBe('workout-analysis.json');
  const analysisBuffer = await readFile(await analysisDownload.path());
  const analysis = JSON.parse(analysisBuffer.toString('utf8')) as Static<
    typeof AnalysisExport
  >;

  expect(analysis.schema_version).toBe(2);
  expect(analysis.period).toEqual({ start: '2026-11-01', end: '2026-11-01' });
  expect(analysis.sessions.map(({ local_date }) => local_date)).toEqual([
    '2026-11-01',
  ]);
  for (const occurrence of analysis.sessions[0].exercises) {
    const catalogEntry = analysis.exercise_catalog.find(
      ({ exercise_id }) => exercise_id === occurrence.exercise_id,
    );
    const source = original.workout_exercises.find(
      ({ order_index }) => order_index === occurrence.order_index,
    )!;
    const sourceExercise = original.exercises.find(
      ({ id }) => id === source.exercise_id,
    )!;

    expect(catalogEntry?.name).toBe(sourceExercise.name);
    expect(catalogEntry?.tracking_type).toBe(sourceExercise.tracking_type);
    expect(occurrence.rest_seconds ?? analysis.defaults.rest_seconds).toBe(
      source.rest_seconds,
    );
    expect(
      occurrence.sets.map((row) =>
        decodeAnalysisSet(analysis, sourceExercise.tracking_type, row),
      ),
    ).toEqual(
      original.sets
        .filter(({ workout_exercise_id }) => workout_exercise_id === source.id)
        .map(
          ({
            id: _id,
            workout_exercise_id: _entryId,
            created_at: _createdAt,
            updated_at: _updatedAt,
            ...record
          }) => record,
        ),
    );
  }

  expect(analysis.sessions[0].exercises).toHaveLength(3);
  await analysisDialog
    .getByRole('button', { name: '閉じる', exact: true })
    .tap();
  await expect(page).toHaveURL(/\/settings$/);
  const [backupDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'バックアップを保存', exact: true }).tap(),
  ]);

  expect(backupDownload.suggestedFilename()).toBe('workout-backup.json');
  const buffer = await readFile(await backupDownload.path());
  const backup = JSON.parse(buffer.toString('utf8')) as Static<typeof Backup>;

  expect(backup.schema_version).toBe(1);
  expect(backup.data).toEqual(saved);
  await expect(page).toHaveURL(/\/settings$/);
  await page.setViewportSize({ width: 390, height: 844 });
  const openRestore = page.getByRole('button', {
    name: /バックアップから復元/,
  });
  const file = {
    name: 'workout-backup.json',
    mimeType: 'application/json',
    buffer,
  };

  await openRestore.click();
  const restoreDialog = page.getByRole('dialog');
  const restoreInput = restoreDialog.getByLabel('復元するファイル', {
    exact: true,
  });

  await restoreInput.setInputFiles({
    name: 'workout-analysis.json',
    mimeType: 'application/json',
    buffer: analysisBuffer,
  });
  await expect(
    restoreDialog.locator('.import-panel').getByRole('alert'),
  ).toBeVisible();
  await expect(
    restoreDialog.getByRole('button', { name: '全データを復元', exact: true }),
  ).toHaveCount(0);
  await restoreInput.setInputFiles(file);
  await expect(
    restoreDialog.getByRole('button', { name: '全データを復元', exact: true }),
  ).toBeVisible();
  await restoreDialog
    .getByRole('button', { name: 'キャンセル', exact: true })
    .click();
  await expect(restoreDialog.locator('.import-preview')).toHaveCount(0);
  await replace(request, emptyState());
  await page.reload();
  await openRestore.click();
  const reopenedDialog = page.getByRole('dialog');

  await reopenedDialog
    .getByLabel('復元するファイル', { exact: true })
    .setInputFiles(file);
  await reopenedDialog
    .getByRole('button', { name: '全データを復元', exact: true })
    .click();
  await expect(
    reopenedDialog.locator('.import-panel').getByRole('status'),
  ).toHaveText('バックアップを復元しました。');
  await page.reload();
  const restored = await readTestDatabase(request);

  expect(restored.data).toEqual(saved);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});

test('PWAのJSON共有を閉じても書き出し画面と期間が残る', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      standalone: { value: true },
      canShare: { value: (data: ShareData) => Boolean(data.files?.length) },
      share: {
        value: async ({ files }: { files: File[] }) => {
          const [file] = files;
          const dataset = document.documentElement.dataset;

          dataset.sharedFile = file.name;
          dataset.sharedMimeType = file.type;
          throw new DOMException('共有を閉じました', 'AbortError');
        },
      },
    });
  });
  await page.route(/\/export\/analysis\.json\?/, (route) => route.abort(), {
    times: 1,
  });
  await page.goto('/settings');
  await page.getByRole('button', { name: /分析用JSONを書き出す/ }).click();
  const dialog = page.getByRole('dialog');
  const start = dialog.getByLabel('開始日', { exact: true });
  const prepare = dialog.getByRole('button', {
    name: '分析用JSONを書き出す',
    exact: true,
  });

  await start.fill('2026-11-01');
  await prepare.click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'ファイルを書き出せませんでした。',
  );
  await prepare.click();
  await dialog
    .getByRole('button', { name: 'workout-analysis.jsonを共有・保存' })
    .click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-shared-file',
    'workout-analysis.json',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-shared-mime-type',
    'application/json',
  );
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(start).toHaveValue('2026-11-01');
  await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('link', { name: '履歴', exact: true }).click();
  await expect(page).toHaveURL(/\/history$/);
});

test('JSONファイル共有に対応しないPWAでは分析用JSONをテキストとして共有できる', async ({
  page,
  request,
}) => {
  await replace(request, fixture());
  await page.addInitScript(() => {
    const originalMatchMedia = window.matchMedia.bind(window);
    let attempts = 0;

    window.matchMedia = (query: string) => {
      const list = originalMatchMedia(query);

      if (
        query === '(display-mode: standalone)' ||
        query === '(pointer: coarse)'
      ) {
        Object.defineProperty(list, 'matches', { value: true });
      }

      return list;
    };

    Object.defineProperties(navigator, {
      canShare: {
        value: (data: ShareData) => {
          if (data.files?.length) {
            return false;
          }

          return Boolean(data.text);
        },
      },
      share: {
        value: async (data: ShareData) => {
          attempts += 1;
          if (attempts === 1) {
            throw new DOMException('共有に失敗しました', 'DataError');
          }

          const dataset = document.documentElement.dataset;

          dataset.sharedText = data.text ?? '';
          dataset.sharedFiles = String(data.files?.length ?? 0);
          throw new DOMException('共有を閉じました', 'AbortError');
        },
      },
    });
  });
  await page.goto('/settings');
  await page.getByRole('button', { name: /分析用JSONを書き出す/ }).click();
  const dialog = page.getByRole('dialog');
  const start = dialog.getByLabel('開始日', { exact: true });
  const end = dialog.getByLabel('終了日', { exact: true });

  await start.fill('2026-11-01');
  await end.fill('2026-11-01');
  await dialog
    .getByRole('button', { name: '分析用JSONを書き出す', exact: true })
    .click();
  const shareButton = dialog.getByRole('button', {
    name: '分析用JSONを共有',
    exact: true,
  });

  await shareButton.click();
  await expect(dialog.getByRole('alert')).toHaveText(
    '分析用JSONを共有できませんでした。',
  );
  await shareButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-shared-files', '0');
  const sharedText = await page
    .locator('html')
    .getAttribute('data-shared-text');
  const analysis = JSON.parse(sharedText ?? '') as Static<
    typeof AnalysisExport
  >;

  expect(analysis.schema_version).toBe(2);
  expect(analysis.period).toEqual({ start: '2026-11-01', end: '2026-11-01' });
  expect(analysis.sessions.map(({ local_date }) => local_date)).toEqual([
    '2026-11-01',
  ]);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(start).toHaveValue('2026-11-01');
  await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
  const [backupDownload] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('button', { name: 'バックアップを保存', exact: true })
      .click(),
  ]);

  expect(backupDownload.suggestedFilename()).toBe('workout-backup.json');
});

test('PCのPWAでは共有シートを経由せずJSONファイルを直接ダウンロードできる', async ({
  page,
  request,
}) => {
  await replace(request, fixture());
  await page.addInitScript(() => {
    const originalMatchMedia = window.matchMedia.bind(window);

    window.matchMedia = (query: string) => {
      const list = originalMatchMedia(query);

      if (query === '(display-mode: standalone)') {
        Object.defineProperty(list, 'matches', { value: true });
      }

      if (query === '(pointer: coarse)') {
        Object.defineProperty(list, 'matches', { value: false });
      }

      return list;
    };

    Object.defineProperties(navigator, {
      canShare: { value: () => true },
      share: {
        value: async () => {
          throw new DOMException('共有に失敗しました', 'NotAllowedError');
        },
      },
    });
  });

  await page.goto('/settings');
  await page.getByRole('button', { name: /分析用JSONを書き出す/ }).click();
  const dialog = page.getByRole('dialog');
  const [analysisDownload] = await Promise.all([
    page.waitForEvent('download'),
    dialog
      .getByRole('button', { name: '分析用JSONを書き出す', exact: true })
      .click(),
  ]);

  expect(analysisDownload.suggestedFilename()).toBe('workout-analysis.json');
  await expect(
    dialog.getByRole('button', { name: 'workout-analysis.jsonを共有・保存' }),
  ).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
  const [backupDownload] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('button', { name: 'バックアップを保存', exact: true })
      .click(),
  ]);

  expect(backupDownload.suggestedFilename()).toBe('workout-backup.json');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('モバイルPWAでファイル共有に失敗した場合はダウンロードへフォールバックする', async ({
  page,
  request,
}) => {
  await replace(request, fixture());
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      standalone: { value: true },
      canShare: { value: (data: ShareData) => Boolean(data.files?.length) },
      share: {
        value: async () => {
          throw new DOMException('共有に失敗しました', 'NotAllowedError');
        },
      },
    });
  });

  await page.goto('/settings');
  await page.getByRole('button', { name: /分析用JSONを書き出す/ }).click();
  const dialog = page.getByRole('dialog');

  await dialog
    .getByRole('button', { name: '分析用JSONを書き出す', exact: true })
    .click();
  const shareButton = dialog.getByRole('button', {
    name: 'workout-analysis.jsonを共有・保存',
    exact: true,
  });
  const [fallbackDownload] = await Promise.all([
    page.waitForEvent('download'),
    shareButton.click(),
  ]);

  expect(fallbackDownload.suggestedFilename()).toBe('workout-analysis.json');
  await expect(shareButton).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('表示テーマが端末の配色に追従し、手動設定が再読み込み後も残る', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/settings');
  const theme = page.getByRole('group', { name: '表示テーマ' });
  const root = page.locator('html');

  await expect(theme.getByRole('button', { name: 'システム' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(0, 0, 0)',
  );
  expect(
    await root.evaluate((element) => element.scrollWidth),
  ).toBeLessThanOrEqual(320);

  await theme.getByRole('button', { name: 'ライト' }).click();
  await expect(root).toHaveCSS('color-scheme', 'light only');
  await page.reload();
  await expect(root).toHaveCSS('color-scheme', 'light only');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await theme.getByRole('button', { name: 'ダーク' }).click();
  await page.reload();
  await expect(root).toHaveCSS('color-scheme', 'dark');

  await theme.getByRole('button', { name: 'システム' }).click();
  await expect(root).toHaveCSS('color-scheme', 'light only');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveCSS('color-scheme', 'dark');
});

test('画面消灯防止のON/OFFが保存され、再読み込み後も維持される', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  const toggleRow = page.locator('li', {
    hasText: '記録中は画面を消灯しない',
  });
  const toggleLabel = toggleRow.locator('label');
  const description = toggleRow.getByText(
    '記録画面の表示中とタイマー計測中の自動ロックを防ぎます',
  );
  const checkbox = toggleRow.locator('input[type="checkbox"]');

  const [rowBox, toggleBox, descBox] = await Promise.all([
    toggleRow.boundingBox(),
    toggleLabel.boundingBox(),
    description.boundingBox(),
  ]);

  expect(rowBox).not.toBeNull();
  expect(toggleBox).not.toBeNull();
  expect(descBox).not.toBeNull();

  if (rowBox && toggleBox && descBox) {
    const rowCenterY = rowBox.y + rowBox.height / 2;
    const toggleCenterY = toggleBox.y + toggleBox.height / 2;

    expect(Math.abs(rowCenterY - toggleCenterY)).toBeLessThanOrEqual(4);
    expect(descBox.x + descBox.width).toBeLessThanOrEqual(toggleBox.x);
  }

  await expect(checkbox).not.toBeChecked();
  await toggleLabel.click();
  await expect(checkbox).toBeChecked();
  await page.reload();
  await expect(checkbox).toBeChecked();
  await toggleLabel.click();
  await expect(checkbox).not.toBeChecked();
});

test('種目の管理で操作メニューが見切れず、編集画面では一覧を隠して右寄せアクションで保存できる', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/exercises');

  // 新規種目を1件作成して検索で1件に絞る
  await page.getByRole('button', { name: '＋ 新しい種目' }).click();
  await expect(page.getByRole('heading', { name: '新しい種目' })).toBeVisible();
  await expect(page.getByLabel('種目検索')).toHaveCount(0);
  await expect(page.locator('.exercise-library')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '＋ 新しい種目' })).toHaveCount(
    0,
  );

  await page.getByLabel('種目名').fill('ライジングエクステンション');
  await page.getByLabel('部位').selectOption('腕');
  await page.getByLabel('器具').selectOption('barbell');
  await page.getByRole('button', { name: '登録', exact: true }).click();
  await expect(page.getByText('保存済み')).toBeVisible();

  await page.getByLabel('種目検索').fill('ライジング');
  await expect(page.locator('.library-item')).toHaveCount(1);

  // 1件表示の状態でも操作メニューが親カードのoverflowで切り取られずタップ可能であること
  await page
    .getByRole('button', { name: 'ライジングエクステンションの操作' })
    .click();
  const editButton = page.getByRole('button', { name: '編集', exact: true });
  const archiveButton = page.getByRole('button', {
    name: '非表示',
    exact: true,
  });

  await assertButtonUnclippedAndTappable(page, editButton);
  await assertButtonUnclippedAndTappable(page, archiveButton);

  // 編集画面では下の検索・一覧が非表示で、ボタンは右寄せ配置される
  await editButton.click();
  await expect(page.getByRole('heading', { name: '種目を編集' })).toBeVisible();
  await expect(page.getByLabel('種目検索')).toHaveCount(0);
  await expect(page.locator('.exercise-library')).toHaveCount(0);

  const formBox = await page.locator('.exercise-form').boundingBox();
  const saveButton = page.getByRole('button', {
    name: '変更を保存',
    exact: true,
  });
  const cancelButton = page.getByRole('button', {
    name: 'キャンセル',
    exact: true,
  });
  const saveBox = await saveButton.boundingBox();
  const cancelBox = await cancelButton.boundingBox();

  expect(formBox).not.toBeNull();
  expect(saveBox).not.toBeNull();
  expect(cancelBox).not.toBeNull();
  expect(saveBox!.x).toBeGreaterThan(cancelBox!.x);
  expect(saveBox!.x + saveBox!.width).toBeGreaterThan(
    formBox!.x + formBox!.width * 0.75,
  );

  // 320px幅でも横はみ出ししないこと
  await page.setViewportSize({ width: 320, height: 667 });
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );

  expect(hasHorizontalOverflow).toBe(false);

  // 変更を保存して再読み込み後も永続化すること
  await page
    .getByLabel('セッティングメモ（任意）')
    .fill('EZバー・ベンチフラット');
  await saveButton.click();
  await expect(page.getByRole('heading', { name: '種目の管理' })).toBeVisible();
  await expect(page.getByText('EZバー・ベンチフラット')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();

  await page.reload();
  await expect(page.getByText('ライジングエクステンション')).toBeVisible();
  await expect(page.getByText('EZバー・ベンチフラット')).toBeVisible();
});

test('テンプレート管理で新規作成・操作メニュー非見切れ・編集・削除が永続化する', async ({
  page,
  request,
}) => {
  await replace(request, fixture());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/templates');

  await expect(page.getByText('テンプレートはまだありません')).toBeVisible();
  await page.getByRole('button', { name: '＋ 新規作成' }).click();
  await page.getByLabel('テンプレート名').fill('脚の日A');
  await page.getByLabel('メモ（任意）').fill('フォーム重視');
  await page.getByRole('button', { name: '＋ 種目を選んで追加' }).click();
  const picker = page.getByRole('dialog');

  await picker.getByRole('button', { name: /^ベンチプレス / }).click();
  await picker.getByRole('button', { name: '完了', exact: true }).click();
  await page.getByRole('button', { name: '保存する', exact: true }).click();

  await expect(page.getByText('脚の日A')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();

  // 1件表示でも操作メニューが親カードでクリップされずタップ可能であること
  await page.getByRole('button', { name: '脚の日Aの操作' }).click();
  const editButton = page.getByRole('button', { name: '編集', exact: true });
  const deleteButton = page.getByRole('button', { name: '削除', exact: true });

  await assertButtonUnclippedAndTappable(page, editButton);
  await assertButtonUnclippedAndTappable(page, deleteButton);

  // 編集して320px幅でも横はみ出しせず永続化すること
  await editButton.click();
  await page.getByLabel('テンプレート名').fill('脚の日B');
  await page.setViewportSize({ width: 320, height: 667 });
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );

  expect(hasHorizontalOverflow).toBe(false);
  await page.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(page.getByText('脚の日B')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();

  await page.reload();
  await expect(page.getByText('脚の日B')).toBeVisible();

  // メニューから確認なしで一発削除し、Undo トーストで復元・再削除の永続化を確認する
  await page.getByRole('button', { name: '脚の日Bの操作' }).click();
  const deleteAfterReload = page.getByRole('button', {
    name: '削除',
    exact: true,
  });

  await assertButtonUnclippedAndTappable(page, deleteAfterReload);
  await deleteAfterReload.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('テンプレートはまだありません')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();

  const undoButton = page.getByRole('button', {
    name: '元に戻す',
    exact: true,
  });

  await assertButtonUnclippedAndTappable(page, undoButton);
  await undoButton.click();
  await expect(page.getByText('脚の日B')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();

  await page.reload();
  await expect(page.getByText('脚の日B')).toBeVisible();

  await page.getByRole('button', { name: '脚の日Bの操作' }).click();
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await expect(page.getByText('テンプレートはまだありません')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();

  await page.reload();
  await expect(page.getByText('テンプレートはまだありません')).toBeVisible();
});

test('履歴の背の低いカードでも操作メニューがcontent-visibilityやoverflowで切り取られない', async ({
  page,
  request,
}) => {
  const minimal = fixture();

  minimal.workouts[0].notes = '';
  minimal.workout_exercises[0].notes = '';
  minimal.sets[0].notes = '';
  await replace(request, minimal);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/history');

  await page.getByRole('button', { name: '2026-11-01の操作' }).click();
  const copyButton = page.getByRole('button', {
    name: 'この構成で今日記録する',
    exact: true,
  });

  await assertButtonUnclippedAndTappable(page, copyButton);
  await copyButton.click();
  await expect(page).toHaveURL(/\/record/);
});

test('ローカル保存モードではサーバー通信なしで記録・再読み込み永続化・設定表示が完結する', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (
      window as unknown as {
        CapacitorCustomPlatform?: {
          name: string;
          plugins: Record<string, unknown>;
        };
      }
    ).CapacitorCustomPlatform = { name: 'android', plugins: {} };
  });
  await page.route('**/api/**', (route) => route.abort());

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/exercises');
  await page.getByRole('button', { name: '＋ 新しい種目' }).click();
  await page.getByLabel('種目名').fill('オフラインスクワット');
  await page.getByLabel('部位').selectOption('脚');
  await page.getByLabel('器具').selectOption('barbell');
  await page.getByRole('button', { name: '登録', exact: true }).click();
  await expect(page.getByText('端末に保存済み')).toBeVisible();

  await page.reload();
  await expect(page.getByText('オフラインスクワット')).toBeVisible();

  await page.goto('/#/settings');
  await expect(
    page.getByRole('button', { name: '保存先 この端末' }),
  ).toBeVisible();
  await expect(
    page.getByText('記録はこの端末内に保存されます。'),
  ).toBeVisible();
});
