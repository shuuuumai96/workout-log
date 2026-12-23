import { expect, test } from '@playwright/test';

type ArchitecturePageModule = {
  buildArchitecturePageHtml: () => {
    html: string;
    groups: string[];
    rules: Array<{ name: string }>;
  };
};

test('ソース依存関係グラフページがエラーなく全モジュールと各タブを描画する', async ({
  page,
}) => {
  const url = new URL(
    '../../tools/generate-architecture-page.mjs',
    import.meta.url,
  ).href;
  const { buildArchitecturePageHtml } = (await import(
    url
  )) as ArchitecturePageModule;
  const { html, groups, rules } = buildArchitecturePageHtml();
  const pageErrors: string[] = [];

  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });

  // 外部CDN（Tailwind）に依存せずオフラインでも決定的に検証する。
  await page.route('https://**', (route) => route.abort());
  await page.setContent(html, { waitUntil: 'domcontentloaded' });

  await expect(page.locator('#arch-nodes .node-card')).toHaveCount(
    groups.length,
  );
  expect(await page.locator('#arch-edges .edge-path').count()).toBeGreaterThan(
    0,
  );

  await page.locator('#arch-nodes .node-card').first().dispatchEvent('click');
  await expect(page.locator('#layer-inspector')).not.toBeEmpty();

  await page.locator('#tab-focus').click();
  expect(await page.locator('#file-list button').count()).toBeGreaterThan(0);

  await page.locator('#tab-rules').click();
  await expect(page.locator('#rules-grid > *')).toHaveCount(rules.length);

  expect(pageErrors).toEqual([]);
});
