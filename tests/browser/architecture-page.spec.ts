import { expect, test } from './fixtures';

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

  await page.locator('#arch-nodes .node-card').first().click();
  await expect(page.locator('#layer-inspector')).not.toBeEmpty();

  // ノード内の文字はみ出しとSVG内テキスト同士の重なりがないことを検証する。
  const geometryIssues = await page.evaluate(() => {
    const issues: string[] = [];
    const nodes = [...document.querySelectorAll('#arch-nodes .node-card')];

    for (const node of nodes) {
      const bg = node.querySelector('.node-bg');

      if (!bg) {
        continue;
      }

      const rect = bg.getBoundingClientRect();

      for (const text of node.querySelectorAll('text')) {
        const tb = text.getBoundingClientRect();

        if (
          tb.left < rect.left + 1 ||
          tb.right > rect.right - 1 ||
          tb.top < rect.top + 1 ||
          tb.bottom > rect.bottom - 1
        ) {
          issues.push(
            `overflow:${text.textContent ?? ''}@${node.getAttribute('aria-label') ?? ''}`,
          );
        }
      }
    }

    const visibleTexts = [
      ...document.querySelectorAll('#arch-svg text'),
    ].filter((el) => getComputedStyle(el).opacity !== '0');

    for (let i = 0; i < visibleTexts.length; i++) {
      const a = visibleTexts[i].getBoundingClientRect();

      for (let j = i + 1; j < visibleTexts.length; j++) {
        const b = visibleTexts[j].getBoundingClientRect();
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);

        if (overlapX > 1 && overlapY > 1) {
          issues.push(
            `collision:${visibleTexts[i].textContent ?? ''}<->${visibleTexts[j].textContent ?? ''}`,
          );
        }
      }
    }

    return issues;
  });

  expect(geometryIssues).toEqual([]);

  await page.locator('#tab-focus').click();
  expect(await page.locator('#file-list button').count()).toBeGreaterThan(0);

  await page.locator('#tab-rules').click();
  await expect(page.locator('#rules-grid > *')).toHaveCount(rules.length);

  expect(pageErrors).toEqual([]);
});
