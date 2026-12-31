import { test, expect } from './fixtures';
import { randomUUID } from 'node:crypto';
import { emptyState } from '../../shared/state';
import { localDate } from '../../shared/domain';
import { mkdirSync } from 'node:fs';
import { replaceTestDatabase } from './helpers';

test('標準ゴシックと各ページのスマートフォン表示を確認する', async ({
  page,
  request,
}) => {
  const data = emptyState();
  const today = localDate();
  const timestamp = new Date().toISOString();
  const id = () => ({
    id: randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });

  for (const [name, muscle_group, equipment] of [
    ['ベンチプレス', '胸', 'barbell'],
    ['ラットプルダウン', '背中', 'machine'],
    ['エアロバイク', '有酸素', 'cardio'],
  ] as const) {
    data.exercises.push({
      ...id(),
      name,
      muscle_group,
      equipment,
      tracking_type: equipment === 'cardio' ? 'cardio' : 'strength',
      uses_assistance: false,
      is_favorite: name === 'ベンチプレス',
      is_archived: false,
      setting_note: '',
    });
  }

  for (const daysAgo of [7, 3, 0]) {
    const day = new Date(`${today}T12:00:00`);

    day.setDate(day.getDate() - daysAgo);
    const workout = { ...id(), local_date: localDate(day), notes: '' };

    data.workouts.push(workout);
    for (const exercise of data.exercises) {
      const link = {
        ...id(),
        session_id: workout.id,
        exercise_id: exercise.id,
        order_index: data.workout_exercises.length,
        rest_seconds: 180,
        notes: '',
      };

      data.workout_exercises.push(link);
      const cardio = exercise.tracking_type === 'cardio';

      for (let index = 0; index < (cardio ? 1 : 3); index++) {
        data.sets.push({
          ...id(),
          workout_exercise_id: link.id,
          set_index: index,
          weight_kg: cardio ? null : daysAgo ? 40 : 42.5,
          reps: cardio ? null : 10,
          assistance_kg: null,
          rir: null,
          set_type: 'normal',
          is_completed: true,
          duration_seconds: cardio ? 1200 : null,
          distance_km: cardio ? 6 : null,
          incline_value: null,
          incline_unit: '%',
          notes: '',
        });
      }
    }
  }

  await replaceTestDatabase(request, data);
  mkdirSync('docs/screenshots', { recursive: true });

  async function capture(name: string) {
    await page.locator('.app-scroll').evaluate((el) => el.scrollTo(0, 0));
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    expect(
      await page
        .locator('body')
        .evaluate((el) => getComputedStyle(el).fontFamily),
    ).not.toContain('Zen Maru Gothic');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
    await page.screenshot({
      path: `docs/screenshots/${name}.png`,
      animations: 'disabled',
    });
  }

  await page.goto('/');
  await expect(page.locator('.status')).toHaveText('保存済み');
  await expect(page.locator('.home-today .home-completed')).toHaveText('7');
  await expect(page.locator('.home-volume-today')).toContainText('4.95');
  await expect(page.locator('.home-cardio-today')).toContainText('40:00');
  const volume = page.getByRole('figure', { name: '過去7日間の総負荷量' });
  const cardio = page.getByRole('figure', {
    name: '過去7日間の有酸素運動時間',
  });

  await expect(volume).toBeVisible();
  await expect(volume.locator('figcaption')).toContainText(`${today}: 2550kg`);
  await expect(cardio).toBeVisible();
  await expect(cardio.locator('figcaption')).toContainText(`${today}: 1200秒`);
  await capture('01-home');
  await page.goto(`/record?date=${today}`);
  await expect(
    page.getByRole('heading', { name: 'ベンチプレス', exact: true }),
  ).toBeVisible();
  await capture('02-record');
  await page
    .getByRole('button', { name: 'セット1の詳細', exact: true })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await capture('10-set-details');
  await page.getByRole('button', { name: '閉じる' }).click();
  await page.goto(`/record/exercises?date=${today}`);
  await expect(page.getByRole('heading', { name: '種目を選択' })).toBeVisible();
  await capture('03-selection');
  await page.goto('/history');
  await expect(page.locator('.history-day').first()).toBeVisible();
  await capture('04-history');
  await page.goto('/analysis');
  await expect(page.locator('.history-chart')).toBeVisible();
  await expect(
    page.locator('.history-chart .recharts-surface').first(),
  ).toBeVisible();
  await capture('05-analysis');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: 'docs/screenshots/05-analysis-desktop.png',
    animations: 'disabled',
  });
  await page
    .getByRole('region', { name: '実施した種目' })
    .getByRole('button', { name: /ベンチプレス/ })
    .click();
  await expect(
    page.locator('.history-chart .recharts-surface').first(),
  ).toBeVisible();
  await page.screenshot({
    path: 'docs/screenshots/05-analysis-detail-desktop.png',
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  await expect(
    page.getByRole('heading', { name: '設定', exact: true }),
  ).toBeVisible();
  await capture('06-settings');
  await page.goto('/exercises');
  await expect(page.getByRole('heading', { name: '種目の管理' })).toBeVisible();
  await capture('07-exercises');
  await page.goto(`/record?date=${today}`);
  await page.getByRole('button', { name: '成果を見る' }).click();
  await expect(page.locator('.session-receipt')).toBeVisible();
  await capture('08-summary');
  await page.goto(`/record/exercises?date=${today}`);
  await page.getByRole('button', { name: '種目を登録', exact: true }).click();
  await page.getByLabel('種目名', { exact: true }).blur();
  await capture('09-register');
});
