import { test, expect } from './fixtures';
import { ROUTE_PATHS } from '../../frontend/src/app/routeParams';
import { emptyState } from '../../shared/state';
import { replaceTestDatabase } from './helpers';

// Windowsの通常のスクロールバーを表示し、幅の変化を検証する。
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test.beforeEach(async ({ request }) => {
  await replaceTestDatabase(request, emptyState());
});

test.describe('タッチ端末のナビゲーション', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('タブをタップしてもドキュメントを再読み込みしない', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'ホーム', exact: true }),
    ).toBeVisible();
    const documentRequests: string[] = [];

    page.on('request', (request) => {
      if (
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame()
      ) {
        documentRequests.push(request.url());
      }
    });

    for (const name of ['履歴', '分析', '設定', 'ホーム', '記録']) {
      const link = page.getByRole('link', { name, exact: true });

      await link.tap();
      await expect(link).toHaveAttribute('aria-current', 'page');
    }

    expect(documentRequests).toEqual([]);
  });
});

test('長い画面と短い画面を切り替えても中央の表示位置がずれない', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/record/exercises');
  await expect(
    page.getByRole('heading', { name: '種目を選択', exact: true }),
  ).toBeVisible();
  const left = await page
    .locator('.app-main')
    .evaluate((el) => el.getBoundingClientRect().left);
  const header = await page
    .locator('.app-name')
    .evaluate((el) => el.getBoundingClientRect().left);
  const scrollArea = page.locator('.app-scroll');
  const scrollAreaClientWidth = await scrollArea.evaluate(
    (el) => el.clientWidth,
  );
  const scrollbarGutter = await scrollArea.evaluate(
    (el) => getComputedStyle(el).scrollbarGutter,
  );
  const scrollbarWidth = await scrollArea.evaluate(
    (el) => el.getBoundingClientRect().width - el.clientWidth,
  );

  expect(scrollbarGutter).toBe('stable');
  // macOSのオーバーレイスクロールバーはレイアウト幅0pxのため、クラシックバー表示環境でのみ幅>0を検証する。
  if (process.platform !== 'darwin') {
    expect(scrollbarWidth).toBeGreaterThan(0);
  }

  expect(
    await scrollArea.evaluate((el) => el.scrollHeight > el.clientHeight),
  ).toBe(true);
  await page.getByRole('link', { name: '履歴', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '履歴', exact: true }),
  ).toBeVisible();
  expect(
    await scrollArea.evaluate((el) => el.scrollHeight > el.clientHeight),
  ).toBe(false);
  expect(await scrollArea.evaluate((el) => el.clientWidth)).toBe(
    scrollAreaClientWidth,
  );
  expect(
    await page
      .locator('.app-main')
      .evaluate((el) => el.getBoundingClientRect().left),
  ).toBe(left);
  expect(
    await page
      .locator('.app-name')
      .evaluate((el) => el.getBoundingClientRect().left),
  ).toBe(header);
});

test('スクロールした画面から切り替えた最初の描画で先頭を表示する', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const frames: { path: string; y: number; heading: string }[] = [];

    Object.assign(window, { navigationFrames: frames });

    function sample() {
      frames.push({
        path: location.pathname,
        y: document.querySelector('.app-scroll')?.scrollTop || 0,
        heading:
          Array.from(document.querySelectorAll('.app-main h1')).find(
            (el) => el.getClientRects().length > 0,
          )?.textContent || '',
      });
      requestAnimationFrame(sample);
    }

    requestAnimationFrame(sample);
  });
  await page.goto('/record/exercises');
  await expect(
    page.getByRole('heading', { name: '種目を選択', exact: true }),
  ).toBeVisible();
  await page.locator('.app-scroll').evaluate((el) => el.scrollTo(0, 500));
  expect(
    await page.locator('.app-scroll').evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(0);
  await page.getByRole('link', { name: '設定', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '設定', exact: true }),
  ).toBeVisible();
  await page.waitForFunction(() =>
    (
      window as unknown as {
        navigationFrames: { path: string; heading: string }[];
      }
    ).navigationFrames.some(
      (frame) => frame.path === '/settings' && frame.heading === '設定',
    ),
  );
  const frames = await page.evaluate(() =>
    (
      window as unknown as {
        navigationFrames: { path: string; y: number; heading: string }[];
      }
    ).navigationFrames.filter(
      (x) => x.path === '/settings' && x.heading === '設定',
    ),
  );

  expect(frames.length).toBeGreaterThan(0);
  expect(frames[0].y).toBe(0);
});

for (const width of [320, 390]) {
  test(`タブを切り替えた最初の描画で本文を透過しない (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/settings');
    await expect(
      page.getByRole('heading', { name: '設定', exact: true }),
    ).toBeVisible();

    for (const name of ['履歴', '分析', 'ホーム', '記録', '設定']) {
      const firstFrame = await page.evaluate((label) => {
        const link = Array.from(
          document.querySelectorAll<HTMLAnchorElement>('.app-nav a'),
        ).find((element) => element.textContent === label)!;

        return new Promise<{ opacity: number; scrollWidth: number }>(
          (resolve) => {
            const observer = new MutationObserver(() => {
              if (link.getAttribute('aria-current') !== 'page') {
                return;
              }

              observer.disconnect();
              const content = document.querySelector('.page-content')!;
              const home = content.querySelector('.home-view');

              resolve({
                opacity:
                  Number(getComputedStyle(content).opacity) *
                  (home ? Number(getComputedStyle(home).opacity) : 1),
                scrollWidth: document.documentElement.scrollWidth,
              });
            });

            observer.observe(link, { attributes: true });
            link.click();
          },
        );
      }, name);

      expect(firstFrame.opacity).toBe(1);
      expect(firstFrame.scrollWidth).toBeLessThanOrEqual(width);
    }
  });
}

test('履歴を初めて開いたときも読み込み表示を挟まず描画し、見出し位置を保つ', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const frames: { heading: string; top: number; active: string }[] = [];

    Object.assign(window, { historyFrames: frames });

    function sample() {
      const heading = Array.from(
        document.querySelectorAll('.app-main h1'),
      ).find((el) => el.getClientRects().length > 0);

      frames.push({
        heading: heading?.textContent || '',
        top: heading?.getBoundingClientRect().top || 0,
        active:
          document.querySelector('.app-nav a[aria-current="page"]')
            ?.textContent || '',
      });
      requestAnimationFrame(sample);
    }

    requestAnimationFrame(sample);
  });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'ホーム', exact: true }),
  ).toBeVisible();
  const homeTop = (await page
    .getByRole('heading', { name: 'ホーム', exact: true })
    .boundingBox())!.y;

  await page.getByRole('link', { name: '履歴', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '履歴', exact: true }),
  ).toBeVisible();
  await page.waitForFunction(() =>
    (
      window as unknown as {
        historyFrames: { active: string }[];
      }
    ).historyFrames.some((frame) => frame.active === '履歴'),
  );
  const frames = await page.evaluate(() =>
    (
      window as unknown as {
        historyFrames: { heading: string; top: number; active: string }[];
      }
    ).historyFrames.filter((x) => x.active === '履歴'),
  );

  expect(frames.length).toBeGreaterThan(0);
  expect(frames[0].heading).toBe('履歴');
  expect(
    (await page
      .getByRole('heading', { name: '履歴', exact: true })
      .boundingBox())!.y,
  ).toBe(homeTop);
});

test.describe('設定の初回表示', () => {
  test.use({ serviceWorkers: 'block' });

  test('設定を開くと追加のJavaScriptを待たずにデータ管理を操作できる', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'ホーム' })).toBeVisible();
    await page.route('**/assets/*.js', (route) => route.abort());

    await page.getByRole('link', { name: '設定', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'バックアップを保存', exact: true }),
    ).toBeEnabled();
    await page.getByRole('button', { name: /バックアップから復元/ }).click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page
        .getByRole('dialog')
        .getByRole('button', { name: '復元ファイルを選ぶ' })
        .click(),
    ]);

    expect(await chooser.element().getAttribute('type')).toBe('file');
  });

  test('設定に直接アクセスすると記録の取得中もテーマを切り替えられる', async ({
    page,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    await page.route('**/api/v1/bootstrap', async (route) => {
      await gate;
      await route.continue();
    });

    try {
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: '設定' })).toBeVisible();
      await expect(page.locator('.status')).toHaveText('読込中');
      await page.getByRole('button', { name: 'ダーク', exact: true }).click();
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page
          .getByRole('button', { name: 'バックアップを保存', exact: true })
          .click(),
      ]);

      expect(download.suggestedFilename()).toBe('workout-backup.json');
      await page.getByRole('button', { name: /バックアップから復元/ }).click();
      await expect(
        page
          .getByRole('dialog')
          .getByRole('button', { name: '復元ファイルを選ぶ' }),
      ).toBeDisabled();
    } finally {
      release();
    }

    await expect(
      page
        .getByRole('dialog')
        .getByRole('button', { name: '復元ファイルを選ぶ' }),
    ).toBeEnabled();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  });

  test('再訪時はAPI応答を待たずにキャッシュから即描画し、変更なければ304で同期する', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'ホーム', exact: true }),
    ).toBeVisible();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const statuses: number[] = [];

    page.on('response', (response) => {
      if (new URL(response.url()).pathname === '/api/v1/bootstrap') {
        statuses.push(response.status());
      }
    });
    await page.route('**/api/v1/bootstrap', async (route) => {
      await gate;
      await route.continue();
    });

    try {
      await page.reload();
      await expect(
        page.getByRole('heading', { name: 'ホーム', exact: true }),
      ).toBeVisible();
      await expect(page.locator('.loading-message')).toHaveCount(0);
    } finally {
      release();
    }

    await expect.poll(() => statuses).toEqual([304]);
  });

  test('初回アクセス時はbootstrapとホーム概要を二重取得せずに描画する', async ({
    page,
  }) => {
    const apiPaths: string[] = [];

    page.on('request', (request) => {
      const { pathname } = new URL(request.url());

      if (pathname.startsWith('/api/v1/')) {
        apiPaths.push(pathname);
      }
    });

    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'ホーム', exact: true }),
    ).toBeVisible();

    expect(
      apiPaths.filter((path) => path === '/api/v1/bootstrap'),
    ).toHaveLength(1);
    expect(apiPaths.filter((path) => path === '/api/v1/home')).toHaveLength(1);
  });

  test('初回起動の読み込み中はスケルトンを表示し、幅320px/390pxで崩れずモーション設定に従う', async ({
    browser,
  }) => {
    for (const width of [390, 320]) {
      for (const path of ['/', '/record']) {
        const context = await browser.newContext({
          viewport: {
            width,
            height: width === 320 ? 568 : 844,
          },
        });
        const coldPage = await context.newPage();
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });

        await coldPage.route('**/api/v1/bootstrap', async (route) => {
          await gate;
          await route.continue().catch(() => {});
        });
        try {
          await coldPage.goto(path, { waitUntil: 'domcontentloaded' });
          const skeleton = coldPage.locator('.loading-message[role="status"]');

          await expect(skeleton).toBeVisible();
          expect(
            await skeleton.locator('.skeleton-bone').count(),
          ).toBeGreaterThan(0);
          const overflow = await coldPage.evaluate(
            () =>
              document.documentElement.scrollWidth >
              document.documentElement.clientWidth,
          );

          expect(overflow).toBe(false);
          release();
          await expect(coldPage.locator('.loading-message')).toHaveCount(0);
        } finally {
          release();
          await context.close();
        }
      }
    }

    const motionContext = await browser.newContext({
      reducedMotion: 'no-preference',
      viewport: { width: 390, height: 844 },
    });
    const motionPage = await motionContext.newPage();
    let releaseMotion!: () => void;
    const motionGate = new Promise<void>((resolve) => {
      releaseMotion = resolve;
    });

    await motionPage.route('**/api/v1/bootstrap', async (route) => {
      await motionGate;
      await route.continue().catch(() => {});
    });
    try {
      await motionPage.goto('/', { waitUntil: 'domcontentloaded' });
      const bone = motionPage
        .locator('.loading-message .skeleton-bone')
        .first();

      await expect(bone).toBeVisible();
      const animationName = await bone.evaluate(
        (element) => getComputedStyle(element, '::after').animationName,
      );

      expect(animationName).toBe('skeleton-shimmer');
    } finally {
      releaseMotion();
      await motionContext.close();
    }

    const reducedContext = await browser.newContext({
      reducedMotion: 'reduce',
      colorScheme: 'dark',
      viewport: { width: 390, height: 844 },
    });
    const reducedPage = await reducedContext.newPage();
    let releaseReduced!: () => void;
    const reducedGate = new Promise<void>((resolve) => {
      releaseReduced = resolve;
    });

    await reducedPage.route('**/api/v1/bootstrap', async (route) => {
      await reducedGate;
      await route.continue().catch(() => {});
    });
    try {
      await reducedPage.goto('/', { waitUntil: 'domcontentloaded' });
      const bone = reducedPage
        .locator('.loading-message .skeleton-bone')
        .first();

      await expect(bone).toBeVisible();
      await expect(reducedPage.locator('html')).toHaveClass(/\bdark\b/);
      const animationName = await bone.evaluate(
        (element) => getComputedStyle(element, '::after').animationName,
      );

      expect(animationName).toBe('none');
    } finally {
      releaseReduced();
      await reducedContext.close();
    }
  });

  test('ホーム概要の遅延時は0件や未記録を表示せずスケルトンを表示する', async ({
    page,
  }) => {
    let releaseHome!: () => void;
    const homeGate = new Promise<void>((resolve) => {
      releaseHome = resolve;
    });

    await page.route('**/api/v1/home*', async (route) => {
      await homeGate;
      await route.continue();
    });

    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(
        page.getByRole('heading', { name: 'ホーム', exact: true }),
      ).toBeVisible();
      await expect(page.locator('.home-today')).toHaveCount(0);
      await expect(page.locator('.home-empty-recent')).toHaveCount(0);
      await expect(
        page.locator('.home-view .skeleton-bone').first(),
      ).toBeVisible();
    } finally {
      releaseHome();
    }

    await expect(page.locator('.home-today')).toBeVisible();
  });

  test('初回bootstrap失敗時はスケルトンを隠し、再試行で復旧できる', async ({
    page,
  }) => {
    let failedOnce = false;

    await page.route('**/api/v1/bootstrap', async (route) => {
      if (!failedOnce) {
        failedOnce = true;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'サーバーエラー' } }),
        });

        return;
      }

      await route.continue();
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.loading-message')).toHaveCount(0);
    await page.getByRole('button', { name: '再試行' }).click();
    await expect(
      page.getByRole('heading', { name: 'ホーム', exact: true }),
    ).toBeVisible();
  });
});

test('主要画面の巡回でCSP違反やコンソールエラーが発生しない', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const cspViolations: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
  await page.exposeFunction('recordCspViolation', (directive: string) => {
    cspViolations.push(directive);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const record = (
        window as unknown as {
          recordCspViolation?: (directive: string) => void;
        }
      ).recordCspViolation;

      record?.(`${event.violatedDirective}:${event.blockedURI}`);
    });
  });

  for (const path of Object.values(ROUTE_PATHS)) {
    await page.goto(path, { waitUntil: 'load' });
    await expect(page.locator('.app-main h1').first()).toBeVisible();
  }

  expect(cspViolations).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
