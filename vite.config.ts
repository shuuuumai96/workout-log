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

const stripDemoManifestPlugin = {
  name: 'strip-demo-manifest',
  transformIndexHtml(html: string) {
    if (!IS_DEMO_MODE) {
      return html;
    }

    return html.replace(/^\s*<link rel="manifest"[^>]*>\r?\n/m, '');
  },
};

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __DEMO_MODE__: JSON.stringify(IS_DEMO_MODE),
  },
  plugins: [react(), tailwindcss(), stripDemoManifestPlugin],
  root: 'frontend',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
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
