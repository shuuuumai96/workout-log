import { test, expect } from './fixtures';
import { fixture } from '../helpers/fixture';
import { dateLabel } from '../../frontend/src/lib/dates';
import { replaceTestDatabase } from './helpers';

test.describe('月表示', () => {
  test.use({ hasTouch: true, reducedMotion: 'reduce' });

  for (const width of [320, 390]) {
    test(`月をめくり、記録日をタップしてノートを開ける (${width}px)`, async ({
      page,
      request,
    }) => {
      const data = fixture();
      const workout = data.workouts[0];

      workout.local_date = '2024-09-30';
      // 画面外の日別ノートへ、連続した記録を飛び越えて移動する。
      const recentDates = Array.from({ length: 14 }, (_, index) => {
        const day = String(index + 10);

        return `2024-09-${day}`;
      });

      for (const date of [...recentDates, '2024-02-29', '2023-12-31']) {
        data.workouts.push({
          ...workout,
          id: crypto.randomUUID(),
          local_date: date,
          notes: `${date}のメモ`,
        });
      }

      await replaceTestDatabase(request, data);
      await page.setViewportSize({ width, height: 680 });
      await page.goto('/history');
      const calendar = page.getByRole('navigation', {
        name: 'ノートの日付索引',
      });
      const day = (date: string) =>
        calendar.getByRole('button', {
          name: `${dateLabel(date)}のノートへ移動`,
        });
      const previous = calendar.getByRole('button', { name: '前の記録月' });
      const next = calendar.getByRole('button', { name: '次の記録月' });

      await expect(
        calendar.getByRole('button', { name: '週表示' }),
      ).toHaveAttribute('aria-pressed', 'true');
      await calendar.getByRole('button', { name: '月表示' }).tap();
      await expect(calendar).toContainText('2024年9月');
      await expect(day('2024-09-01')).toBeDisabled();
      await expect(day('2024-09-30')).toBeEnabled();
      await expect(day('2024-08-31')).toHaveCount(0);
      await expect(next).toBeDisabled();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      await previous.tap();
      await expect(calendar).toContainText('2024年2月');
      await expect(day('2024-02-29')).toBeEnabled();
      await expect(day('2024-03-01')).toHaveCount(0);
      await previous.tap();
      await expect(calendar).toContainText('2023年12月');
      await expect(previous).toBeDisabled();
      await next.tap();
      await calendar.getByRole('button', { name: '週表示' }).tap();
      await expect(day('2024-02-29')).toHaveAttribute('aria-pressed', 'true');
      await calendar.getByRole('button', { name: '月表示' }).tap();
      await day('2024-02-29').tap();

      const edit = page.getByRole('button', {
        name: `${dateLabel('2024-02-29')} 編集`,
      });

      await expect(edit).toBeInViewport();
      await expect(page.getByText('2024-02-29のメモ')).toBeInViewport();
      await edit.tap();
      await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(
        '2024-02-29',
      );
    });
  }
});

for (const width of [320, 390]) {
  test(`履歴と記録をスクロールしても上部バーが透けない (${width}px)`, async ({
    page,
    request,
  }) => {
    const data = fixture();
    const set = data.sets[0];

    for (let index = 1; index <= 20; index++) {
      data.sets.push({ ...set, id: crypto.randomUUID(), set_index: index });
    }

    await replaceTestDatabase(request, data);
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: width === 320 ? 'light' : 'dark' });
    await page.goto('/history');

    const header = page.getByRole('banner');
    const scrollArea = page.locator('.app-scroll');

    for (const selector of ['.notebook-index', '.record-controls']) {
      const controls = page.locator(selector);

      await expect(controls).toBeVisible();
      const initialHeader = await header.boundingBox();

      for (const offset of [180, 600, 330, 740]) {
        await scrollArea.evaluate(
          (element, top) => element.scrollTo(0, top),
          offset,
        );
        expect(await header.boundingBox()).toEqual(initialHeader);
      }

      const headerBox = (await header.boundingBox())!;
      const controlsBox = (await controls.boundingBox())!;

      expect(
        await scrollArea.evaluate((element) => element.scrollTop),
      ).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(headerBox.y).toBe(0);
      expect(controlsBox.y).toBeCloseTo(headerBox.height);
      const surface = await page.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      );

      await expect(header).toHaveCSS('background-color', surface);
      await expect(controls).toHaveCSS('background-color', surface);
      expect(
        await controls.evaluate((element) => {
          const { left, top, width, height } = element.getBoundingClientRect();
          const front = document.elementFromPoint(
            left + width / 2,
            top + height / 2,
          );

          return element.contains(front);
        }),
      ).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      if (selector === '.notebook-index') {
        await page
          .getByRole('button', {
            name: `${dateLabel('2026-11-01')}のノートへ移動`,
          })
          .click();
        await page
          .getByRole('button', { name: `${dateLabel('2026-11-01')} 編集` })
          .click();
      }
    }
  });
}

test('日別ノートで全メモを読み、週・前回へ移動して日付から編集できる', async ({
  page,
  request,
}) => {
  const data = fixture();

  data.exercises[0].name = 'スクワット';
  data.workouts[0].notes = '今日のメモ：疲労は少なめ';
  data.sets[0].notes = '足裏全体で押す\n最後の2回はゆっくり';
  const older = {
    ...data.workouts[0],
    id: crypto.randomUUID(),
    local_date: '2026-10-19',
    notes: '前の週のメモ',
  };
  const link = {
    ...data.workout_exercises[0],
    id: crypto.randomUUID(),
    session_id: older.id,
    notes: '足幅を確認',
  };

  data.workouts.push(older);
  data.workout_exercises.push(link);
  data.sets.push(
    {
      ...data.sets[0],
      id: crypto.randomUUID(),
      workout_exercise_id: link.id,
      notes: '前回は足幅を狭く',
    },
    {
      ...data.sets[0],
      id: crypto.randomUUID(),
      set_index: 1,
      is_completed: false,
      reps: null,
      notes: '次のセットは軽めに',
    },
  );
  await replaceTestDatabase(request, data);
  await page.goto('/history');
  const first = page.getByRole('article', {
    name: '2026-11-01のノート',
    exact: true,
  });

  await expect(first).toContainText(data.workouts[0].notes);
  await expect(first).toContainText('足裏全体で押す');
  await expect(first).toContainText('42.5 kg × 10回');
  await expect(first).toContainText('入力途中');
  await page.getByRole('button', { name: '前の記録週', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: `${dateLabel('2026-10-19')}のノートへ移動`,
      exact: true,
    }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '次の記録週', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: `${dateLabel('2026-11-01')}のノートへ移動`,
      exact: true,
    }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page
    .getByRole('button', {
      name: `前回 ${dateLabel('2026-10-19')}のスクワットへ移動`,
      exact: true,
    })
    .click();
  await expect(
    page.getByText('前回は足幅を狭く', { exact: true }),
  ).toBeInViewport();
  await page
    .getByRole('button', {
      name: `${dateLabel('2026-11-01')}のノートへ移動`,
      exact: true,
    })
    .click();
  await expect(
    first.getByRole('button', {
      name: `${dateLabel('2026-11-01')} 編集`,
      exact: true,
    }),
  ).toBeInViewport();
  await page.getByText('絞り込み', { exact: true }).click();
  await page
    .getByRole('group', { name: 'セットの状態' })
    .getByRole('button', { name: '完了済み', exact: true })
    .click();
  await expect(page.locator('.notebook-set')).toHaveCount(2);
  await expect(page.locator('.history-list')).not.toContainText('入力途中');
  await page.setViewportSize({ width: 320, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  await first
    .getByRole('button', {
      name: `${dateLabel('2026-11-01')} 編集`,
      exact: true,
    })
    .click();
  await expect(page.getByLabel('記録日', { exact: true })).toHaveValue(
    '2026-11-01',
  );
});

test('分析タブで全体バランスから種目別詳細へ遷移し、種目区分ごとに意味のある指標と自己ベストを表示する', async ({
  page,
  request,
}) => {
  const data = fixture();

  data.exercises[0].name = 'スクワット';
  const pullup = {
    ...data.exercises[0],
    id: crypto.randomUUID(),
    name: '懸垂',
    muscle_group: '背中',
    equipment: 'bodyweight' as const,
    tracking_type: 'strength' as const,
  };
  const bike = {
    ...data.exercises[0],
    id: crypto.randomUUID(),
    name: 'エアロバイク',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
  };
  const pullupLink = {
    ...data.workout_exercises[0],
    id: crypto.randomUUID(),
    exercise_id: pullup.id,
    order_index: 1,
  };
  const bikeLink = {
    ...data.workout_exercises[0],
    id: crypto.randomUUID(),
    exercise_id: bike.id,
    order_index: 2,
  };

  data.exercises.push(pullup, bike);
  data.workout_exercises.push(pullupLink, bikeLink);
  data.sets.push(
    {
      ...data.sets[0],
      id: crypto.randomUUID(),
      workout_exercise_id: pullupLink.id,
      weight_kg: null,
      reps: 12,
    },
    {
      ...data.sets[0],
      id: crypto.randomUUID(),
      workout_exercise_id: bikeLink.id,
      weight_kg: null,
      reps: null,
      duration_seconds: 900,
      distance_km: 5,
    },
  );
  await replaceTestDatabase(request, data);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/analysis');

  // 全体ビューでは意味のない最大重量・推定1RMを出さず、2×2タイルを兼ねた全体指標と部位バランスを表示する
  const overviewMetrics = page.getByRole('group', { name: '全体の指標' });
  const chartSection = page.getByRole('region', { name: '全体の推移' });

  await expect(overviewMetrics).toBeVisible();
  const chartBox = (await chartSection.boundingBox())!;
  const metricsBox = (await overviewMetrics.boundingBox())!;

  expect(metricsBox.y - (chartBox.y + chartBox.height)).toBeGreaterThanOrEqual(
    12,
  );
  await expect(overviewMetrics).toContainText('完了セット数');
  await expect(overviewMetrics).toContainText('総負荷量');
  await expect(overviewMetrics).not.toContainText('推定1RM');
  await expect(overviewMetrics).not.toContainText('最大重量');
  await expect(
    page.getByRole('region', { name: '部位別のバランス' }),
  ).toContainText('背中');

  // タイルタップでチャート指標を切り替えられる
  await overviewMetrics.getByRole('button', { name: /総負荷量/ }).click();
  await expect(page.locator('.history-chart-title')).toContainText('総負荷量');

  // 部位タップで絞り込みと解除ができる
  await page
    .getByRole('region', { name: '部位別のバランス' })
    .getByRole('button', { name: /背中/ })
    .click();
  await expect(
    page.getByRole('region', { name: '実施した種目' }),
  ).toContainText('背中の種目');
  await page.getByRole('button', { name: 'すべて表示', exact: true }).click();

  // 実施種目リストから重量種目へドリルダウン
  await page
    .getByRole('region', { name: '実施した種目' })
    .getByRole('button', { name: /スクワット/ })
    .click();
  const exerciseMetrics = page.getByRole('group', { name: '種目の指標' });

  await expect(exerciseMetrics).toContainText('推定1RM');
  await expect(exerciseMetrics).toContainText('最大重量');
  await expect(page.getByRole('region', { name: '自己ベスト' })).toContainText(
    '過去最高重量',
  );
  await expect(
    page.getByRole('region', { name: 'この種目の履歴' }),
  ).toContainText('42.5kg × 10');

  // 自重種目へ切り替えると回数系の指標のみになる
  await page
    .getByRole('group', { name: '分析の対象' })
    .getByRole('button', { name: '懸垂', exact: true })
    .click();
  await expect(exerciseMetrics).toContainText('最大回数');
  await expect(exerciseMetrics).not.toContainText('最大重量');
  await expect(page.locator('.history-chart-title')).toContainText('12');

  // 種目選択ボトムシートから有酸素種目へ切り替える
  await page.getByRole('button', { name: '種目を選ぶ', exact: true }).click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await dialog.getByLabel('種目を検索').fill('バイク');
  await dialog.getByRole('button', { name: /エアロバイク/ }).click();
  await expect(exerciseMetrics).toContainText('時間');
  await expect(exerciseMetrics).toContainText('距離');
  await expect(exerciseMetrics).toContainText('ペース');
  await exerciseMetrics
    .getByRole('button', { name: 'ペース', exact: true })
    .click();
  await expect(page.locator('.history-chart-title')).toContainText('3分00秒');

  // 320px幅でも横スクロールが発生しない
  await page.setViewportSize({ width: 320, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
});
