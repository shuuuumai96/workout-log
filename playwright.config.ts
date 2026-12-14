import { defineConfig } from '@playwright/test';

const port = process.env.PLAYWRIGHT_PORT || '3100';
const baseURL = 'http://127.0.0.1:' + port;
const channel = process.env.PLAYWRIGHT_CHANNEL ?? 'msedge';
const databasePath =
  process.env.PLAYWRIGHT_DATABASE_PATH || 'data/browser-test.db';

export default defineConfig({
  workers: 1,
  testDir: './tests/browser',
  use: {
    ...(channel ? { channel } : {}),
    baseURL,
    viewport: { width: 390, height: 844 },
  },
  webServer: {
    command: 'bun run start',
    url: baseURL + '/api/v1/health',
    env: {
      PORT: port,
      DATABASE_PATH: databasePath,
      NODE_ENV: 'test',
    },
    reuseExistingServer: false,
  },
});
