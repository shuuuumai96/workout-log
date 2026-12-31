import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { BACKUP_SCHEMA_VERSION, type AppState } from '../../shared/schemas';

const basePort = Number(process.env.PLAYWRIGHT_PORT || '3100');
const MAX_WORKER_PORT_OFFSET = 64;
const MIN_TAPPABLE_HEIGHT_PX = 40;

/**
 * メニュー項目やボタンがビューポート内に収まり、親要素の overflow-hidden や
 * content-visibility、固定バーに遮られず実際にヒット（タップ可能）できることを検証する。
 */
export async function assertButtonUnclippedAndTappable(
  page: Page,
  button: Locator,
) {
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  const viewport = page.viewportSize();

  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(MIN_TAPPABLE_HEIGHT_PX);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);

  const hit = await button.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const topElement = document.elementFromPoint(cx, cy);

    return Boolean(
      topElement && (element === topElement || element.contains(topElement)),
    );
  });

  expect(hit).toBe(true);
}

export async function replaceTestDatabase(
  request: APIRequestContext,
  data: AppState,
) {
  const bootstrap = await request.get('/api/v1/bootstrap');
  const actualPort = Number(new URL(bootstrap.url()).port);

  expect(actualPort).toBeGreaterThanOrEqual(basePort);
  expect(actualPort).toBeLessThan(basePort + MAX_WORKER_PORT_OFFSET);
  const { revision } = (await bootstrap.json()) as { revision: number };
  const result = await request.post('/api/v1/import/backup', {
    data: {
      backup: {
        schema_version: BACKUP_SCHEMA_VERSION,
        application_version: '0.0.1',
        exported_at: new Date().toISOString(),
        data,
      },
      confirm: true,
      revision,
    },
  });

  expect(result.ok(), await result.text()).toBeTruthy();

  return (await result.json()) as { revision: number };
}

export async function readTestDatabase(request: APIRequestContext) {
  const [backupRes, bootstrapRes] = await Promise.all([
    request.get('/api/v1/export/backup.json'),
    request.get('/api/v1/bootstrap'),
  ]);

  expect(backupRes.ok()).toBeTruthy();
  expect(bootstrapRes.ok()).toBeTruthy();
  const backup = (await backupRes.json()) as { data: AppState };
  const { revision } = (await bootstrapRes.json()) as { revision: number };

  return { data: backup.data, revision };
}
