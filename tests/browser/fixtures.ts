import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { test as base, expect } from '@playwright/test';

const DEFAULT_BASE_PORT = 3100;
const DEFAULT_DATABASE_PATH = 'data/browser-test.db';
const SERVER_READY_TIMEOUT_MS = 15_000;
const SERVER_POLL_INTERVAL_MS = 25;
const E2E_AUTOSAVE_DELAY_MS = 50;

type WorkerServer = {
  baseURL: string;
  port: number;
  databasePath: string;
};

function resolveWorkerDatabasePath(workerIndex: number): string {
  const basePath =
    process.env.PLAYWRIGHT_DATABASE_PATH || DEFAULT_DATABASE_PATH;

  if (basename(basePath) === 'workout.db') {
    throw new Error(
      `通常利用のデータベースはテスト対象にできません: ${basePath}`,
    );
  }

  if (workerIndex === 0) {
    return basePath;
  }

  const ext = extname(basePath);
  const stem = ext ? basePath.slice(0, -ext.length) : basePath;

  return `${stem}-w${workerIndex}${ext}`;
}

function cleanupWorkerDatabase(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${dbPath}${suffix}`, { force: true });
  }
}

async function waitForServerReady(
  healthUrl: string,
  child: ChildProcess,
  getStderr: () => string,
): Promise<void> {
  const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `テストサーバーが起動中に終了しました (exit=${child.exitCode}): ${getStderr()}`,
      );
    }

    try {
      const response = await fetch(healthUrl);

      if (response.ok) {
        return;
      }
    } catch {
      // 起動完了まで再試行する
    }

    await new Promise((resolve) =>
      setTimeout(resolve, SERVER_POLL_INTERVAL_MS),
    );
  }

  throw new Error(
    `テストサーバーの起動がタイムアウトしました (${healthUrl}): ${getStderr()}`,
  );
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) {
    return;
  }

  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 3000);

    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

export const test = base.extend<object, { workerServer: WorkerServer }>({
  workerServer: [
    async ({ browserName }, provide, workerInfo) => {
      void browserName;
      const basePort = Number(process.env.PLAYWRIGHT_PORT || DEFAULT_BASE_PORT);
      const port = basePort + workerInfo.workerIndex;
      const baseURL = `http://127.0.0.1:${port}`;
      const databasePath = resolveWorkerDatabasePath(workerInfo.workerIndex);
      let stderr = '';

      const child = spawn('bun', ['backend/server.ts'], {
        env: {
          ...process.env,
          PORT: String(port),
          HOST: '127.0.0.1',
          DATABASE_PATH: databasePath,
          NODE_ENV: 'test',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      try {
        await waitForServerReady(
          `${baseURL}/api/v1/health`,
          child,
          () => stderr,
        );
        await provide({ baseURL, port, databasePath });
      } finally {
        await stopServer(child);
        if (workerInfo.workerIndex > 0) {
          cleanupWorkerDatabase(databasePath);
        }
      }
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ workerServer }, provide) => {
    await provide(workerServer.baseURL);
  },
  context: async ({ context }, provide) => {
    await context.addInitScript((delayMs: number) => {
      (
        window as Window & { __WORKOUT_AUTOSAVE_DELAY_MS__?: number }
      ).__WORKOUT_AUTOSAVE_DELAY_MS__ = delayMs;
    }, E2E_AUTOSAVE_DELAY_MS);
    await provide(context);
  },
});

export { expect };

export type { APIRequestContext, Page } from '@playwright/test';
