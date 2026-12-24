import { expect, type APIRequestContext } from '@playwright/test';
import { BACKUP_SCHEMA_VERSION, type AppState } from '../../shared/schemas';

const basePort = Number(process.env.PLAYWRIGHT_PORT || '3100');
const MAX_WORKER_PORT_OFFSET = 64;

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
