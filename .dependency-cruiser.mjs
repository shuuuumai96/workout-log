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
        'フロントエンドのlib層からUIフレームワーク・状態管理・DOM・グラフ・ルーターへの依存を禁止する',
      from: { path: '^frontend/src/lib/' },
      to: {
        path: '^node_modules/(konsta|jotai|recharts|react-dom|react-router|react-router-dom)/',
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
      name: 'no-frontend-components-to-lib-or-shared',
      severity: 'error',
      comment:
        '共通UI部品（components/）を純粋なプレゼンテーション層に保ち、lib/・shared/への依存を禁止する',
      from: { path: '^frontend/src/components/' },
      to: { path: '^(frontend/src/lib/|shared/)' },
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
      name: 'no-frontend-external-to-feature-internals',
      severity: 'error',
      comment:
        'features/<name>/の外部からは公開ファサード（index.ts）経由のみ許可し、内部ファイルへの直接参照を禁止する',
      from: { path: '^frontend/src/(?!features/)' },
      to: { path: '^frontend/src/features/[^/]+/(?!index\\.ts$)' },
    },
    {
      name: 'no-frontend-main-to-internals',
      severity: 'error',
      comment:
        '起動層（main.tsx）はapp/Root.tsxとstyles/のみを参照し、他層・共有層・UI/状態ライブラリへの直接依存を禁止する',
      from: { path: '^frontend/src/main\\.tsx$' },
      to: {
        path: '(^frontend/src/(?!app/Root\\.tsx$|styles/)|^shared/|^node_modules/(konsta|jotai|recharts|react-router|react-router-dom)/)',
      },
    },
    {
      name: 'no-frontend-app-to-main',
      severity: 'error',
      comment: 'アプリ層（app/）から起動層（main.tsx）への逆方向依存を禁止する',
      from: { path: '^frontend/src/app/' },
      to: { path: '^frontend/src/main\\.tsx$' },
    },
    {
      name: 'no-frontend-app-to-root',
      severity: 'error',
      comment:
        'app/内の他モジュールから最上位エントリ（app/Root.tsx）への逆方向依存を禁止する',
      from: { path: '^frontend/src/app/(?!Root\\.tsx$)' },
      to: { path: '^frontend/src/app/Root\\.tsx$' },
    },
    {
      name: 'no-frontend-app-to-recharts',
      severity: 'error',
      comment:
        'アプリ層（app/）からグラフ描画ライブラリ（recharts）への直接依存を禁止する',
      from: { path: '^frontend/src/app/' },
      to: { path: '^node_modules/recharts/' },
    },
    {
      name: 'no-frontend-external-to-api-internals',
      severity: 'error',
      comment:
        'HTTP/ローカル/デモトランスポート内部への直接参照を禁止し、lib/api.ts経由に統一する',
      from: { path: '^frontend/src/(?!lib/)' },
      to: {
        path: '^frontend/src/lib/(apiErrors|platformTransport|demoTransport|demoQueries|demoStore|localTransport|localStore|inMemoryApiEngine|connectionTransfer)\\.ts$',
      },
    },

    // === Backend: 公開ファサード境界と層間バイパス禁止 ===
    {
      name: 'no-backend-entrypoints-to-internals',
      severity: 'error',
      comment:
        '起動エントリー（server.ts/openapi.ts）はapp.tsのみを参照し、他層へ直接依存しない',
      from: { path: '^backend/(server|openapi)\\.ts$' },
      to: {
        path: '^backend/(?!app\\.ts$)',
      },
    },
    {
      name: 'no-backend-backup-cli-to-app',
      severity: 'error',
      comment:
        '独立オンラインバックアップCLI（backup.ts）からアプリ層・永続化層・共有層への依存を禁止する',
      from: { path: '^backend/backup\\.ts$' },
      to: {
        path: '^(backend/|shared/|node_modules/)',
      },
    },
    {
      name: 'no-backend-http-helpers-to-app-or-lower',
      severity: 'error',
      comment:
        'HTTP補助モジュール（errorHandler/requestSecurity/openapiComponents）からapp/services/db/domainへの依存を禁止する',
      from: {
        path: '^backend/(errorHandler|requestSecurity|openapiComponents)\\.ts$',
      },
      to: {
        path: '^backend/(app|server|openapi|backup)\\.ts$|^backend/(services|db|domain)/',
      },
    },
    {
      name: 'no-backend-non-services-to-db',
      severity: 'error',
      comment:
        '永続化層（db/）へアクセスできるのはservices/index.tsのみ。entry/routes/domain/errorsからの直接依存を全面禁止する',
      from: {
        path: '^backend/(?!(services|db)/)',
        pathNot: '^backend/backup\\.ts$',
      },
      to: {
        path: '^backend/db/|^(bun:sqlite|node:sqlite|node_modules/drizzle-orm)',
      },
    },
    {
      name: 'no-backend-service-impl-to-db',
      severity: 'error',
      comment:
        '個別サービスモジュールから永続化層（db/）への直接依存を禁止し、リポジトリinterface経由で結合度を下げる（組み立てはservices/index.tsのみ）',
      from: { path: '^backend/services/(?!index\\.ts$)[^/]+\\.ts$' },
      to: { path: '^backend/db/' },
    },
    {
      name: 'no-backend-non-services-to-domain',
      severity: 'error',
      comment:
        'ドメイン検証層（domain/）を呼べるのはservices/とdb/のみ。entry/routes/errorsからの直接依存を禁止する',
      from: { path: '^backend/(?!(services|db|domain)/)' },
      to: { path: '^backend/domain/' },
    },
    {
      name: 'no-backend-external-to-route-internals',
      severity: 'error',
      comment:
        'routes/の外部からは公開ファサード（routes/index.ts）経由のみ許可し、内部ファイルへの直接参照を禁止する',
      from: { path: '^backend/(?!routes/)' },
      to: { path: '^backend/routes/(?!index\\.ts$)' },
    },
    {
      name: 'no-backend-external-to-service-internals',
      severity: 'error',
      comment:
        'services/の外部からは公開ファサード（services/index.ts）経由のみ許可し、内部ファイルへの直接参照を禁止する',
      from: { path: '^backend/(?!services/)' },
      to: { path: '^backend/services/(?!index\\.ts$)' },
    },
    {
      name: 'no-backend-external-to-db-internals',
      severity: 'error',
      comment:
        'db/の外部からは公開ファサード（db/store.ts）経由のみ許可し、内部ファイル・ORM・SQLiteドライバへの直接参照を禁止する',
      from: { path: '^backend/(?!db/)' },
      to: { path: '^backend/db/(?!store\\.ts$)' },
    },

    // === Backend: routes/ 層の制約 ===
    {
      name: 'no-backend-routes-to-entry-or-errors',
      severity: 'error',
      comment:
        'ルート層（routes/）から起動・構成層およびerrors/versionへの逆方向・不要依存を禁止する',
      from: { path: '^backend/routes/' },
      to: { path: '^backend/[^/]+\\.ts$' },
    },
    {
      name: 'no-backend-route-to-route',
      severity: 'error',
      comment:
        'ルート定義モジュール間の横方向依存を禁止する（共通処理はresponses.ts/httpCache.tsへ置き、集約はindex.tsのみ）',
      from: {
        path: '^backend/routes/(?!(index|httpCache|responses)\\.ts$)([^/]+)\\.ts$',
      },
      to: {
        path: '^backend/routes/(?!(httpCache|responses)\\.ts$)',
      },
    },
    {
      name: 'no-backend-route-helpers-to-routes-or-services',
      severity: 'error',
      comment:
        'ルート共通補助（httpCache.ts/responses.ts）からルート定義やservices層への依存を禁止する',
      from: { path: '^backend/routes/(httpCache|responses)\\.ts$' },
      to: { path: '^backend/(routes/|services/)' },
    },

    // === Backend: services/ 層の制約 ===
    {
      name: 'no-backend-services-to-upper-layers',
      severity: 'error',
      comment: 'サービス層からルート層・起動構成層への逆方向依存を禁止する',
      from: { path: '^backend/services/' },
      to: {
        path: '^backend/(routes/|app\\.ts$|server\\.ts$|openapi\\.ts$|openapiComponents\\.ts$|errorHandler\\.ts$|requestSecurity\\.ts$|backup\\.ts$)',
      },
    },
    {
      name: 'no-backend-services-to-http-or-storage-libs',
      severity: 'error',
      comment:
        'サービス層はHTTPフレームワーク・HTTPステータス・TypeBox・ORM・SQLiteドライバに依存しない',
      from: { path: '^backend/services/' },
      to: {
        path: '(^shared/httpStatus\\.ts$|^node_modules/(fastify|@fastify/|@sinclair/typebox|drizzle-orm)|^(bun|node):sqlite$)',
      },
    },
    {
      name: 'no-backend-service-to-service',
      severity: 'error',
      comment:
        '独立したサービスモジュール間の横方向依存を禁止する（集約はindex.ts、純粋補助はtransfer.ts→analysisExport.ts、pushTimer.ts→pushProtocol.tsのみ）',
      from: {
        path: '^backend/services/(?!(index|transfer|pushTimer)\\.ts$)[^/]+\\.ts$',
      },
      to: {
        path: '^backend/services/',
      },
    },
    {
      name: 'no-backend-transfer-to-other-services',
      severity: 'error',
      comment:
        'transfer.tsからanalysisExport.ts以外のサービスモジュールへの横方向依存を禁止する',
      from: { path: '^backend/services/transfer\\.ts$' },
      to: { path: '^backend/services/(?!analysisExport\\.ts$)' },
    },
    {
      name: 'no-backend-push-timer-to-other-services',
      severity: 'error',
      comment:
        'pushTimer.tsからpushProtocol.ts以外のサービスモジュールへの横方向依存を禁止する',
      from: { path: '^backend/services/pushTimer\\.ts$' },
      to: { path: '^backend/services/(?!pushProtocol\\.ts$)' },
    },
    {
      name: 'no-backend-pure-service-helpers-to-db-or-domain',
      severity: 'error',
      comment:
        '純粋補助モジュール（analysisExport.ts/pushProtocol.ts）からdb/・domain/への依存を禁止する',
      from: { path: '^backend/services/(analysisExport|pushProtocol)\\.ts$' },
      to: { path: '^backend/(db|domain)/' },
    },

    // === Backend: db/ 層の制約 ===
    {
      name: 'no-backend-db-to-upper-layers',
      severity: 'error',
      comment:
        'DB層から上位層（services/routes/起動構成層/version）への逆方向依存を禁止する',
      from: { path: '^backend/db/' },
      to: {
        path: '^backend/(services/|routes/|(?!errors\\.ts$)[^/]+\\.ts$)',
      },
    },
    {
      name: 'no-backend-db-to-http-or-typebox',
      severity: 'error',
      comment:
        'DB層からHTTPフレームワーク・HTTPステータス・TypeBox・共有分析ロジックへの直接依存を禁止する',
      from: { path: '^backend/db/' },
      to: {
        path: '(^shared/(httpStatus|analytics)\\.ts$|^node_modules/(fastify|@fastify/|@sinclair/typebox))',
      },
    },

    // === Backend: domain/・errors/version 層の制約 ===
    {
      name: 'no-backend-domain-to-infra',
      severity: 'error',
      comment:
        'ドメイン検証層（domain/）は純粋に保ち、DB・サービス・ルート・起動構成層・HTTP・外部I/Oへの依存を禁止する',
      from: { path: '^backend/domain/' },
      to: {
        path: '(^backend/(db/|services/|routes/|(?!errors\\.ts$)[^/]+\\.ts$)|^shared/httpStatus\\.ts$|^node_modules/(fastify|@fastify/|@sinclair/typebox|drizzle-orm)|^bun:sqlite$|^(?:node:)?(sqlite|fs|http|https|net|tls|child_process)$)',
      },
    },
    {
      name: 'no-backend-errors-to-anything',
      severity: 'error',
      comment:
        '基盤定義（errors.ts/version.ts）からbackend内他モジュールおよびHTTP/DB/フレームワークへの依存を全面禁止する',
      from: { path: '^backend/(errors|version)\\.ts$' },
      to: {
        path: '(^backend/|^shared/httpStatus\\.ts$|^node_modules/(fastify|@fastify/|@sinclair/typebox|drizzle-orm)|^(bun|node):sqlite$)',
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
