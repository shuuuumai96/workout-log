/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: '循環依存を禁止する',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-frontend-to-backend',
      severity: 'error',
      comment: 'フロントエンドからバックエンドへの直接依存を禁止する',
      from: { path: '^frontend/src/' },
      to: { path: '^backend/' },
    },
    {
      name: 'no-backend-to-frontend',
      severity: 'error',
      comment: 'バックエンドからフロントエンドへの直接依存を禁止する',
      from: { path: '^backend/' },
      to: { path: '^frontend/' },
    },
    {
      name: 'no-shared-to-app',
      severity: 'error',
      comment:
        '共有モジュールからフロントエンド・バックエンドへの依存を禁止する',
      from: { path: '^shared/' },
      to: { path: '^(backend|frontend)/' },
    },
    {
      name: 'no-frontend-lib-to-upper-layers',
      severity: 'error',
      comment:
        'フロントエンドのlib層から上位層（components/journal/features/app/main）への逆方向依存を禁止する',
      from: { path: '^frontend/src/lib/' },
      to: {
        path: '^frontend/src/(components|journal|features|app|main\\.tsx)',
      },
    },
    {
      name: 'no-frontend-lib-to-ui-frameworks',
      severity: 'error',
      comment:
        'フロントエンドのlib層からUIフレームワーク・グラフ・ルーターへの依存を禁止する',
      from: { path: '^frontend/src/lib/' },
      to: {
        path: '^node_modules/(konsta|recharts|react-router|react-router-dom)/',
      },
    },
    {
      name: 'no-frontend-components-to-upper-layers',
      severity: 'error',
      comment:
        '共通UI部品（components/）から状態層・機能層・アプリ層への逆方向依存を禁止する',
      from: { path: '^frontend/src/components/' },
      to: { path: '^frontend/src/(journal|features|app|main\\.tsx)' },
    },
    {
      name: 'no-frontend-components-to-router-or-state',
      severity: 'error',
      comment:
        '共通UI部品（components/）からJotai・ルーター・グラフへの直接依存を禁止する',
      from: { path: '^frontend/src/components/' },
      to: {
        path: '^node_modules/(jotai|recharts|react-router|react-router-dom)/',
      },
    },
    {
      name: 'no-frontend-journal-to-upper-layers',
      severity: 'error',
      comment:
        '状態・永続化層（journal/）からUI部品・機能層・アプリ層への逆方向依存を禁止する',
      from: { path: '^frontend/src/journal/' },
      to: { path: '^frontend/src/(components|features|app|main\\.tsx)' },
    },
    {
      name: 'no-frontend-journal-to-ui-frameworks',
      severity: 'error',
      comment:
        '状態・永続化層（journal/）からUIライブラリ・グラフ・ルーターへの依存を禁止する',
      from: { path: '^frontend/src/journal/' },
      to: {
        path: '^node_modules/(konsta|recharts|react-router|react-router-dom)/',
      },
    },
    {
      name: 'no-frontend-external-to-journal-internals',
      severity: 'error',
      comment:
        'journal/の外部からは公開ファサード（journal/index.ts）経由のみ許可し、内部ファイルへの直接参照を禁止する',
      from: { path: '^frontend/src/(?!journal/)' },
      to: { path: '^frontend/src/journal/(?!index\\.ts$)' },
    },
    {
      name: 'no-frontend-features-to-upper-layers',
      severity: 'error',
      comment:
        '機能層（features/）からアプリ層（app/）・起動層（main.tsx）への逆方向依存を禁止する',
      from: { path: '^frontend/src/features/' },
      to: { path: '^frontend/src/(app|main\\.tsx)' },
    },
    {
      name: 'no-frontend-feature-to-feature',
      severity: 'error',
      comment:
        '異なる機能モジュール（features/<name>/）間の横方向依存を禁止する（共有コードはlib/components/journalへ置く）',
      from: { path: '^frontend/src/features/([^/]+)/' },
      to: {
        path: '^frontend/src/features/',
        pathNot: '^frontend/src/features/$1/',
      },
    },
    {
      name: 'no-frontend-main-to-features-or-components',
      severity: 'error',
      comment:
        '起動層（main.tsx）から機能層・UI部品層への直接依存を禁止する（app/経由で組み立てる）',
      from: { path: '^frontend/src/main\\.tsx$' },
      to: { path: '^frontend/src/(features|components)/' },
    },
    {
      name: 'no-frontend-app-to-main',
      severity: 'error',
      comment: 'アプリ層（app/）から起動層（main.tsx）への逆方向依存を禁止する',
      from: { path: '^frontend/src/app/' },
      to: { path: '^frontend/src/main\\.tsx$' },
    },
    {
      name: 'no-frontend-external-to-api-internals',
      severity: 'error',
      comment:
        'HTTPクライアント内部（apiErrors.ts/platformTransport.ts）への直接参照を禁止し、lib/api.ts経由に統一する',
      from: { path: '^frontend/src/(?!lib/)' },
      to: { path: '^frontend/src/lib/(apiErrors|platformTransport)\\.ts$' },
    },
    {
      name: 'no-backend-domain-to-infra',
      severity: 'error',
      comment:
        'バックエンドのドメイン検証層からDB・サービス・ルート層への依存を禁止する',
      from: { path: '^backend/domain/' },
      to: { path: '^backend/(db|services|routes|app|server|openapi)' },
    },
    {
      name: 'no-backend-db-to-upper-layers',
      severity: 'error',
      comment:
        'DB層から上位層（services/routes/app等）への逆方向依存を禁止する',
      from: { path: '^backend/db/' },
      to: { path: '^backend/(services|routes|app|server|openapi)' },
    },
    {
      name: 'no-backend-db-to-http-or-typebox',
      severity: 'error',
      comment: 'DB層からHTTPステータスやTypeBoxへの直接依存を禁止する',
      from: { path: '^backend/db/' },
      to: {
        path: '(^shared/httpStatus\\.ts$|^node_modules/@sinclair/typebox)',
      },
    },
    {
      name: 'no-backend-services-to-routes',
      severity: 'error',
      comment: 'サービス層からルート層・起動層への逆方向依存を禁止する',
      from: { path: '^backend/services/' },
      to: { path: '^backend/(routes|app|server|openapi)' },
    },
    {
      name: 'no-backend-services-to-db-internals',
      severity: 'error',
      comment:
        'サービス層はStore経由でDBへアクセスし、DB内部実装・ORMへ直接依存しない',
      from: { path: '^backend/services/' },
      to: { path: '(^backend/db/(?!store\\.ts$)|^node_modules/drizzle-orm)' },
    },
    {
      name: 'no-backend-routes-to-db-internals',
      severity: 'error',
      comment:
        'ルート層はStore経由でDBへアクセスし、DB内部ファイルへ直接依存しない',
      from: { path: '^backend/routes/' },
      to: { path: '^backend/db/(?!store\\.ts$)' },
    },
    {
      name: 'no-backend-route-to-route',
      severity: 'error',
      comment:
        'ルート定義モジュール間の横方向依存を禁止する（共通処理はresponses.ts/httpCache.tsへ置く）',
      from: {
        path: '^backend/routes/(views|resources|analytics|transfer|push)\\.ts$',
      },
      to: {
        path: '^backend/routes/(views|resources|analytics|transfer|push)\\.ts$',
      },
    },
    {
      name: 'no-orphans',
      severity: 'error',
      comment: 'どこからも参照されない孤立モジュールを検出する',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$',
          '\\.d\\.ts$',
          '^backend/(server|openapi|backup)\\.ts$',
          '^frontend/src/main\\.tsx$',
          '^frontend/src/styles/',
        ],
      },
      to: {},
    },
  ],
  options: {
    parser: 'swc',
    doNotFollow: {
      path: 'node_modules',
    },
    tsConfig: {
      fileName: 'tsconfig.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: {
      text: {
        highlightFocused: true,
      },
    },
  },
};
