import { readFileSync } from 'node:fs';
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
      const promoted = withoutPreload.replace(
        /^(\s*<script type="module" crossorigin src="[^"]+"><\/script>)/m,
        `    <script type="module" crossorigin src="${href}"></script>\n$1`,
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
              test: /[\\/]frontend[\\/]src[\\/]lib[\\/]earlyFetch(?:Boot)?\.ts$/,
            },
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
            {
              name: 'vendor-ui',
              test: /[\\/]node_modules[\\/](konsta|jotai)[\\/]/,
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
