import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const DEFAULT_API_PROXY_TARGET = 'http://127.0.0.1:3000';
const packageMetadata: unknown = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
);
const APP_VERSION =
  typeof packageMetadata === 'object' &&
  packageMetadata !== null &&
  'version' in packageMetadata &&
  typeof packageMetadata.version === 'string'
    ? packageMetadata.version
    : '0.0.0';

const IS_DEMO_MODE = process.env.VITE_DEMO_MODE === 'true';
const IS_ANDROID_APP = process.env.VITE_ANDROID_APP === 'true';
const SKIP_WEB_HTML_ENHANCEMENTS = IS_DEMO_MODE || IS_ANDROID_APP;

const stripDemoManifestPlugin = {
  name: 'strip-demo-manifest',
  transformIndexHtml(html: string) {
    if (!SKIP_WEB_HTML_ENHANCEMENTS) {
      return html;
    }

    return html.replace(/^\s*<link rel="manifest"[^>]*>\r?\n/m, '');
  },
};

const promoteEarlyFetchPlugin = {
  name: 'promote-early-fetch',
  apply: 'build' as const,
  transformIndexHtml: {
    order: 'post' as const,
    handler(html: string) {
      if (SKIP_WEB_HTML_ENHANCEMENTS) {
        return html;
      }

      const match = html.match(
        /^\s*<link rel="modulepreload" crossorigin href="([^"]*\/early-fetch-[^"]+\.js)">\r?\n/m,
      );

      if (!match) {
        throw new Error(
          'early-fetch チャンクの modulepreload リンクが dist/index.html に見つかりません',
        );
      }

      const href = match[1];
      const withoutPreload = html.replace(match[0], '');
      const promoted = withoutPreload
        .replace(
          /^(\s*<script type="module" crossorigin src="[^"]+"><\/script>)/m,
          `    <script type="module" crossorigin fetchpriority="high" src="${href}"></script>\n$1`,
        )
        .replace(
          /<link rel="stylesheet" crossorigin href="([^"]+\.css)">/,
          '<link rel="stylesheet" crossorigin fetchpriority="high" href="$1">',
        );

      if (promoted === withoutPreload) {
        throw new Error(
          'early-fetch チャンクの挿入先となるエントリ script タグが dist/index.html に見つかりません',
        );
      }

      return promoted;
    },
  },
};

/**
 * 本アプリは <KonstaApp theme="ios"> 固定のため、Konsta テーマが吐き出す
 * Material Design 3 専用（--k-color-md-* / --color-md-* / .k-material / .k-md-*）の
 * 絶対にマッチしないデッド CSS をビルド時に安全に除去する。
 */
const stripUnusedMaterialCssPlugin = {
  name: 'strip-unused-material-css',
  apply: 'build' as const,
  generateBundle(
    _options: unknown,
    bundle: Record<string, { type: string; source?: string | Uint8Array }>,
  ) {
    for (const [fileName, item] of Object.entries(bundle)) {
      if (
        !fileName.endsWith('.css') ||
        item.type !== 'asset' ||
        typeof item.source !== 'string'
      ) {
        continue;
      }

      item.source = item.source
        // Material Design 3 専用カスタムプロパティ宣言を除去
        .replace(/--(?:k-)?color-md-[a-z0-9-]+:[^;{}]+;?/g, '')
        // .k-md-vibrant / .k-md-monochrome / .k-material だけのリーフルールを除去
        .replace(
          /(?:^|(?<=[{}]))[^{};@]*\.(?:k-md-(?:vibrant|monochrome)|k-material)[^{};@]*\{[^{}]*\}/g,
          '',
        )
        // 空になった :root や括弧ブロック内の余分なセミコロンを整理
        .replace(/;+\}/g, '}');
    }
  },
};

const injectSwPrecachePlugin = {
  name: 'inject-sw-precache',
  apply: 'build' as const,
  closeBundle() {
    if (SKIP_WEB_HTML_ENHANCEMENTS) {
      return;
    }

    const indexPath = resolve('dist/index.html');
    const swPath = resolve('dist/sw.js');

    if (!existsSync(indexPath) || !existsSync(swPath)) {
      return;
    }

    const html = readFileSync(indexPath, 'utf8');
    const criticalAssets = new Set<string>(['/', '/icon-192.png']);

    for (const match of html.matchAll(
      /(?:src|href)="(\/assets\/[A-Za-z0-9_-]+\.(?:js|css))"/g,
    )) {
      criticalAssets.add(match[1]);
    }

    const urls = [...criticalAssets];
    const hash = createHash('sha256')
      .update(urls.join('\n'))
      .digest('hex')
      .slice(0, 8);
    const swSource = readFileSync(swPath, 'utf8');
    const nextSw = swSource
      .replace(
        /const CACHE_VERSION = \/\*__SW_CACHE_VERSION__\*\/ '[^']+';/,
        `const CACHE_VERSION = 'v9-${hash}';`,
      )
      .replace(
        /const PRECACHE_URLS = \/\*__SW_PRECACHE_URLS__\*\/ \[[\s\S]*?\];/,
        `const PRECACHE_URLS = ${JSON.stringify(urls)};`,
      );

    if (nextSw === swSource) {
      throw new Error(
        'dist/sw.js のプリキャッシュプレースホルダーが見つかりません',
      );
    }

    writeFileSync(swPath, nextSw, 'utf8');
  },
};

export default defineConfig({
  base: process.env.VITE_BASE_PATH || (IS_ANDROID_APP ? './' : '/'),
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __DEMO_MODE__: JSON.stringify(IS_DEMO_MODE),
    __ANDROID_APP__: JSON.stringify(IS_ANDROID_APP),
  },
  plugins: [
    react(),
    tailwindcss(),
    stripDemoManifestPlugin,
    promoteEarlyFetchPlugin,
    stripUnusedMaterialCssPlugin,
    injectSwPrecachePlugin,
  ],
  root: 'frontend',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'early-fetch',
              priority: 30,
              test: /[\\/]frontend[\\/]src[\\/]lib[\\/]earlyFetch(?:Boot)?\.ts$/,
            },
            {
              name: 'vendor-react',
              priority: 25,
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
            {
              name: 'vendor-ui',
              priority: 25,
              test: /[\\/]node_modules[\\/](konsta|jotai)[\\/]/,
            },
            {
              name: 'app-core',
              priority: 15,
              test(id: string) {
                const normalized = id.replaceAll('\\', '/');

                if (
                  /\/shared\/(?!schemas\.ts$|exportFiles\.ts$|analysisExport\.ts$)/.test(
                    normalized,
                  )
                ) {
                  return true;
                }

                if (
                  /\/frontend\/src\/(journal|components)\//.test(normalized)
                ) {
                  return true;
                }

                if (
                  /\/frontend\/src\/lib\/(?!earlyFetch(?:Boot)?\.ts$|localTransport\.ts$|localStore\.ts$|localQueries\.ts$|inMemoryApiEngine\.ts$|demoStore\.ts$|demoTransport\.ts$|snapshotIntegrity\.ts$|connectionTransfer\.ts$)/.test(
                    normalized,
                  )
                ) {
                  return true;
                }

                return false;
              },
            },
          ],
        },
      },
    },
  },
  server: {
    ...(process.env.CHOKIDAR_USEPOLLING === 'true'
      ? { watch: { usePolling: true } }
      : {}),
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '**/{data,backups,.codex,.aws,.jj}/**',
        '*.{db,sqlite,sqlite3}{,-shm,-wal}',
      ],
    },
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || DEFAULT_API_PROXY_TARGET,
        changeOrigin: false,
      },
    },
  },
});
