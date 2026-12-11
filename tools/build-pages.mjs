import { spawnSync } from 'node:child_process';
import { copyFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateArchitecturePage } from './generate-architecture-page.mjs';

const basePath = process.env.VITE_BASE_PATH || '/workout-log/';

const result = spawnSync('bun', ['run', 'vite', 'build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DEMO_MODE: 'true',
    VITE_BASE_PATH: basePath,
  },
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

// デモ版では PWA インストール催促と Service Worker 登録を行わない。
for (const filename of ['manifest.webmanifest', 'sw.js']) {
  rmSync(resolve('dist', filename), { force: true });
}

copyFileSync(resolve('dist', 'index.html'), resolve('dist', '404.html'));
generateArchitecturePage();
