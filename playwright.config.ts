import { availableParallelism } from 'node:os';
import { defineConfig } from '@playwright/test';

const channel = process.env.PLAYWRIGHT_CHANNEL ?? 'msedge';
const defaultWorkers = Math.min(
  4,
  Math.max(2, Math.floor(availableParallelism() / 2)),
);
const workers = process.env.PLAYWRIGHT_WORKERS
  ? Number(process.env.PLAYWRIGHT_WORKERS)
  : defaultWorkers;

export default defineConfig({
  fullyParallel: true,
  workers,
  testDir: './tests/browser',
  use: {
    ...(channel ? { channel } : {}),
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  },
});
