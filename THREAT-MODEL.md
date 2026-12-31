# Threat model: workout-log

<!-- threat-model-format: 1 -->

## System

workout-log は個人用の筋力トレーニング・有酸素運動記録ウェブアプリケーションである。単一の Bun プロセス（Fastify 5 + SQLite/Drizzle）が `/api/v1/` REST API とビルド済み React/Vite PWA（`dist/`）を配信する。
所有者が自宅 PC・VPS 等で Docker Compose によりセルフホストし、ホスト側は `127.0.0.1:3000` でのみ待ち受け、Tailscale Serve 経由の HTTPS（Tailnet 内かつ ACL で制限された所有者の端末のみ）でアクセスする。
認証機能は意図的に未実装であり、ネットワーク境界（Tailscale Serve + ACL）とサーバー側の Host/Origin/Funnel 検証で保護する。
リポジトリのうち `tests/**`、`docs/**`、`compose.dev.yaml`、`.devcontainer/**`、および GitHub Pages 向けデモ版ビルド（`VITE_DEMO_MODE=true`）は本番コンテナイメージに同梱されない。

## Principals

- P1 外部ウェブページ / 悪意あるサイト: 所有者のブラウザで同時に開かれる別オリジンのページ。Controls: クロスサイト HTTP リクエスト、`Origin`/`Sec-Fetch-Site` ヘッダー、DNS リバインディング時の `Host` ヘッダー、iframe 埋め込み。Trusted for: nothing。
- P2 インターネット経由の未認可クライアント: Tailscale Funnel の誤有効化や公開バインド誤設定により到達し得る外部クライアント。Controls: 任意の HTTP リクエスト、ヘッダー（`Host`、`Tailscale-Funnel-Request` 等）、リクエストボディ。Trusted for: nothing。
- P3 同一ホスト上のローカルプロセス: サーバーホスト上で `127.0.0.1:3000` へ接続可能な他プロセス（ホストは所有者管理だが別サービス同居を想定 `(assumed)`）。Controls: ループバック宛 HTTP リクエスト。Trusted for: nothing（アプリ層ではループバック接続を認証なしで受理するためホスト分離に依存）。
- P4 Tailnet 内の所有者クライアント: Tailscale ACL で許可された所有者自身のスマートフォン・PC ブラウザ。Controls: 全 API への読み書き、JSON バックアップ復元データ、Web Push エンドポイント URL、ブラウザ内下書き・キャッシュ。Trusted for: 自身の記録の閲覧・編集・削除・バックアップ復元・PWA 利用。
- P5 ホスト運用者: Docker Compose・Tailscale Serve・環境変数・`bun run backup` CLI を操作する所有者。Controls: コンテナ構成、ボリューム権限、環境変数（`WORKOUT_ALLOWED_ORIGINS`、`DATABASE_PATH`、`BACKUP_DIR`、`VAPID_SUBJECT`）、SQLite ファイル。Trusted for: サーバー・コンテナ・DB ファイルの完全な運用管理。

## Assets

- A1 トレーニング記録データの完全性・可用性（SQLite `workout.db`）: 不正な書き換え、不整合な復元、トランザクション不備による長期記録の破壊・喪失。
- A2 トレーニング記録・メモの機密性: CSRF・DNS リバインディング・Funnel 誤公開・キャッシュ誤設定による個人記録の外部漏えい。
- A3 サーバー実行環境とネットワーク境界: Web Push 経路での SSRF、静的配信でのパストラバーサルによる DB/設定ファイル露出、コンテナ権限昇格。
- A4 VAPID 秘密鍵と Web Push 購読エンドポイント（`meta.vapid_jwk`・`push_timers.endpoint`）: ログや応答への漏えいによる通知なりすまし・乱用。
- A5 クライアント端末のオフライン下書き・PWA キャッシュ（`localStorage`・Cache Storage）: XSS やキャッシュ汚染によるデータ消失・任意コード実行。

## Wanted

- W1 Tailscale Funnel 拒否・Host 検証・Origin/`Sec-Fetch-Site` 検証の回避（CSRF、DNS リバインディング、プロキシヘッダー悪用による読み書き）。Where: S1, S2, S3, S5. Why: 認証がない設計のため、HTTP 境界防御の回避はそのまま全データの漏えい・破壊に直結する。
- W2 JSON バックアップ復元・エクスポートによるデータ破壊・整合性破綻・過大入力による DoS、または `backend/backup.ts` におけるファイル権限・パス操作の不備。Where: S3, S4, S6. Why: DB 全体置換とバックアップファイル生成を担うため、検証漏れや原子性欠如で全履歴を失う恐れがある。
- W3 `@fastify/static` および SPA フォールバックでの意図しないファイル露出（`dist/` 外アクセス等）や `Cache-Control` 適用漏れ。Where: S1, S6. Why: SQLite ファイル露出や機密 API 応答のキャッシュ残留を防ぐ必要がある。
- W4 SQLite / Drizzle 層での SQL インジェクション、外部キー/トランザクション不整合、楽観ロック（revision）回避。Where: S4, S2, S3. Why: 記録の正確性とデータ保全が最優先であり、DB 層の欠陥はサイレントなデータ破損を引き起こす。
- W5 Web Push タイマー（`endpoint` 検証・VAPID 署名・ログ出力）での SSRF または秘密鍵・エンドポイントトークン漏えい `(assumed)`。Where: S5, S1. Why: サーバーから外部 URL へ `fetch` を行う唯一の経路であり、VAPID 秘密鍵を DB に保持しているため。
- W6 PWA・Service Worker・オフライン保存（`localStorage` 下書き/キャッシュ）での XSS、キャッシュ汚染、または破損データ復元によるデータ消失。Where: S6, S1. Why: 同一オリジン上で任意スクリプトが動くと認証なし API を全権限で操作できる。
- W7 Dockerfile / Compose / ビルド構成における root 実行、不要ファイル・開発依存の同梱、または `127.0.0.1` 限定バインドからの逸脱。Where: S7. Why: コンテナ分離とローカル限定公開の前提が崩れると外部露出リスクが高まる。

## Not wanted

- N1 ユーザー認証・ログイン・RBAC の未実装、および Tailnet 内の認可済みクライアント（P4）が全記録へ読み書きできること。
  Reason: accepted risk / handled elsewhere（個人用セルフホストアプリであり、端末制限は Tailscale Serve + ACL に委ねる設計）。Source: `README.md`, `docs/development.md`, ユーザー前提条件。
- N2 同一ホスト上のローカルプロセス（P3）からのループバック（`localhost` / `127.0.0.1` / `[::1]`）接続を認証なしで受理すること。
  Reason: accepted risk（ローカル開発および Tailscale Serve 転送のための仕様）。Source: `backend/requestSecurity.ts`, `docs/development.md`。
- N3 GitHub Pages デモ版（`DEMO_MODE`・`frontend/src/lib/demoStore.ts` / `demoTransport.ts`）のみに閉じ、セルフホスト本番構成に到達しない問題。
  Reason: does not ship（デモ版はブラウザ内のサンプルデータ専用で本番サーバーを持たない）。Source: `README.md`, `.github/workflows/deploy-pages.yml`。
- N4 テストコード・フィクスチャ（`tests/**`）のみに閉じた問題。
  Reason: does not ship（本番コンテナイメージに含まれない）。Source: `Dockerfile`。

## Validation

- V1 指摘には、攻撃者プリンシパル（P1〜P5）、具体的な入力または HTTP リクエスト、通過または欠落した制御のファイル・シンボル、到達するシンク、および具体的なセキュリティ影響を示すこと。
- V2 既存の検証コマンドは `bun run check`（Lint・型チェック・`tests/security.test.ts` や `tests/backup.test.ts` 等を含む単体/API テスト）、`bun run build`、`bun run test:ui`（Playwright E2E）。ユニットレビュー・差分レビューではコマンドを実行せず、ソース根拠で検証する。

## Surfaces

### S1 HTTP 境界・リクエスト防御・静的配信

- paths: `backend/server.ts`, `backend/app.ts`, `backend/requestSecurity.ts`, `backend/errorHandler.ts`, `backend/errors.ts`, `backend/openapi.ts`, `backend/openapiComponents.ts`, `backend/version.ts`
- reached by: P1, P2, P3, P4
- input: HTTP リクエストライン、パス、`Host`/`Origin`/`Sec-Fetch-Site`/`Tailscale-Funnel-Request` 等のヘッダー、JSON ボディ（既定上限 10 MiB）。
- invariants:
  - I1 許可されたループバックまたは `WORKOUT_ALLOWED_ORIGINS` 以外の `Host`、および `tailscale-funnel-request` ヘッダー付きリクエストは `onRequest` で 403 拒否する。Enforced: `backend/requestSecurity.ts` `registerRequestSecurity`。
  - I2 `GET`/`HEAD`/`OPTIONS` 以外の書き込み系リクエストは `Sec-Fetch-Site` が `cross-site`/`same-site`、または許可オリジンと不一致な `Origin` の場合に 403 拒否する。Enforced: `backend/requestSecurity.ts` `registerRequestSecurity`。
  - I3 全レスポンスに `Content-Security-Policy`（`default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'` 等）、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff` を付与し、`/api/` 配下（URL エンコード済みパス含む）には `Cache-Control: no-store` を設定する。Enforced: `backend/requestSecurity.ts` `registerRequestSecurity`。
  - I4 静的ファイル配信はビルド済み `dist/` のみをルートとし、`/api/` 未定義パスは JSON 404、`/assets/` 未定義パスは 404 を返し、それ以外のみ `index.html` へフォールバックする。Enforced: `backend/app.ts` `createApp`。
  - I5 サーバーエラー（5xx）は内部詳細を隠し汎用メッセージのみ返却し、ログでは認証・秘密鍵・Push エンドポイント関連フィールドをマスクする。Enforced: `backend/errorHandler.ts` `registerErrorHandler`, `backend/app.ts` `LOG_REDACT_PATHS`。
- sinks: `@fastify/static` ファイル読み出し、HTTP レスポンスヘッダー出力、構造化ログ出力。

### S2 コア REST API（ビュー・リソース・分析・差分更新）

- paths: `backend/routes/index.ts`, `backend/routes/views.ts`, `backend/routes/resources.ts`, `backend/routes/analytics.ts`, `backend/routes/httpCache.ts`, `backend/routes/responses.ts`, `backend/services/index.ts`, `backend/services/journal.ts`, `backend/services/resources.ts`, `backend/services/analytics.ts`, `backend/services/analysisExport.ts`
- reached by: P1, P3, P4
- input: パスパラメータ（`:id`）、クエリパラメータ（日付・月・種目 ID・部位・件数上限）、JSON リクエストボディ（差分更新パッチ、個別リソース作成/更新）。
- invariants:
  - I6 全ルートの入力（params/querystring/body）を Fastify の TypeBox スキーマ（`coerceTypes: false`, `removeAdditional: false`）で厳密検証する。Enforced: `backend/app.ts` `createApp`, `backend/routes/views.ts` `registerViewRoutes`, `backend/routes/resources.ts` `registerResourceRoutes`, `backend/routes/analytics.ts` `registerAnalyticsRoutes`。
  - I7 ビューキャッシュ（ETag / 304）はグローバル `revision` と紐づけて管理し、更新後に古いレスポンスを返さない。Enforced: `backend/routes/httpCache.ts` `createRevisionViewCache`。
- sinks: データベース読み書き呼び出し、レスポンス圧縮（gzip/brotli）および JSON シリアライズ。

### S3 JSON エクスポート/復元・SQLite オンラインバックアップ

- paths: `backend/routes/transfer.ts`, `backend/services/transfer.ts`, `backend/domain/validateState.ts`, `backend/backup.ts`, `shared/exportFiles.ts`, `shared/schemas.ts`, `shared/state.ts`
- reached by: P1, P3, P4, P5
- input: `POST /api/v1/import/backup` の JSON ボディ（上限 32 MiB）、分析エクスポート期間クエリ、CLI 実行時の環境変数 `DATABASE_PATH`/`BACKUP_DIR`。
- invariants:
  - I8 JSON バックアップ復元は TypeBox スキーマ検証とボディ上限（32 MiB）を通過した後、ID 重複・日付妥当性・全参照整合性を `validateState` で検証し、`revision` 一致を確認したうえで `confirm: true` の場合のみ全置換する。Enforced: `backend/routes/transfer.ts` `registerTransferRoutes`, `backend/services/transfer.ts` `TransferService.restoreBackup`, `backend/domain/validateState.ts` `validateState`。
  - I9 SQLite バックアップ CLI は対象 DB を読み取り専用で開き、期待テーブル・`migrations`・`meta.revision` を検証してから Online Backup API で一時ディレクトリへ書き出し、`0700`/`0600` 権限でアトミックに配置する。Enforced: `backend/backup.ts`。
- sinks: SQLite 全テーブル削除・一括挿入、ファイルシステムへのディレクトリ/一時ファイル作成・リネーム・権限変更。

### S4 SQLite / Drizzle 永続化層

- paths: `backend/db/**`, `shared/domain.ts`, `shared/exerciseRules.ts`, `shared/journalChanges.ts`, `shared/recordContent.ts`, `shared/recordIndex.ts`, `shared/setFields.ts`, `shared/storagePrecision.ts`, `shared/workoutMerge.ts`, `shared/analytics.ts`, `shared/analysisExport.ts`, `shared/personalBest.ts`, `shared/apiPaths.ts`, `shared/httpStatus.ts`
- reached by: P3, P4, P5
- input: サービス層から渡される検証済みエンティティ、差分パッチ、クエリフィルタ条件。
- invariants:
  - I10 DB 接続初期化時に `PRAGMA foreign_keys = ON` と `PRAGMA journal_mode = WAL` を有効化し、参照整合性を DB レベルでも強制する。Enforced: `backend/db/migrations.ts` `initializeDatabase`。
  - I11 複数テーブルにまたがる更新・削除・バックアップ全置換は `immediate` トランザクション内で実行し、グローバル `revision` を検証・更新する。Enforced: `backend/db/mutations.ts` `applyMutationBatch`, `replaceFullBackupState`, `deleteResourceById`, `bumpRevision`。
  - I12 SQL 実行は Drizzle クエリビルダーまたはパラメータバインディングを使用し、ユーザー入力を SQL 文字列へ直接連結しない。Enforced: `backend/db/queries.ts`, `backend/db/mutations.ts`, `backend/db/pushTimers.ts`。
- sinks: `bun:sqlite` クエリ実行（`db.run` / `db.query` / Drizzle `sql`）、ファイルシステム上の SQLite DB 読み書き。

### S5 Web Push タイマー・VAPID 送信経路

- paths: `backend/routes/push.ts`, `backend/services/pushTimer.ts`
- reached by: P1, P3, P4
- input: `PUT /api/v1/push/timer`・`POST /api/v1/push/timer/cancel` の `endpoint` 文字列および `fireAtMs` 整数、環境変数 `VAPID_SUBJECT`。
- invariants:
  - I13 Push 送信先 `endpoint` は 2048 文字以下・`https:`・ポート/認証情報なし・パスあり・許可された標準ブラウザ Push ホスト（`fcm.googleapis.com`・`android.googleapis.com`・`.push.apple.com`・`.push.services.mozilla.com`・`.notify.windows.com`）のみ受理し、登録時・起動復元時・送信直前の 3 か所で検証し、送信 `fetch` はリダイレクト拒否・タイムアウト付きで実行する。Enforced: `backend/services/pushTimer.ts` `validatePushEndpoint`, `defaultDispatcher`。
  - I14 アクティブタイマー数は上限 32 件・発火時刻は許容時間窓内に制限し、エラーログにはエンドポイントの origin のみ記録して秘密鍵断片や URL トークンを出力しない。Enforced: `backend/services/pushTimer.ts` `PushTimerService.schedule`, `pruneExcessTimers`, `buildSafeErrorLogMeta`。
- sinks: サーバー側アウトバウンド `fetch(endpoint, { method: 'POST' })`、ECDSA (P-256) VAPID 署名生成、`meta`・`push_timers` テーブルへの保存。

### S6 PWA・Service Worker・オフライン保存・フロントエンド

- paths: `frontend/index.html`, `frontend/public/sw.js`, `frontend/public/manifest.webmanifest`, `frontend/src/**`
- reached by: P1, P4
- input: ユーザー入力（種目名・数値・メモ）、インポートするローカル JSON ファイル、API レスポンス、`localStorage` 保存データ、Service Worker の `fetch`/`push`/`notificationclick` イベント。
- invariants:
  - I15 Service Worker は同一オリジンの `GET` かつ明示ホワイトリスト（`SHELL_PATHS`・`PUBLIC_ASSETS`・`BUILD_ASSET`）のみキャッシュ対象とし、`/api/` や `Cache-Control: no-store`、リダイレクト応答、想定外 `Content-Type` はキャッシュしない。Enforced: `frontend/public/sw.js` `resolveFetchRoute`, `isCacheable`。
  - I16 クライアント側バックアップ復元は 32 MiB 上限と未保存変更の有無を確認し、プレビュー（`confirm: false`）を経て明示確認（`confirm: true`）で実行する。Enforced: `frontend/src/features/settings/ImportPanel.tsx` `ImportPanel`。
  - I17 `localStorage` の bootstrap キャッシュは構造検証に通らない破損データを自動破棄し、下書き保存時の容量不足時はキャッシュを退避して下書きを保護する。Enforced: `frontend/src/journal/bootstrapCache.ts` `localStorageBootstrapCache`, `frontend/src/journal/draftStorage.ts` `keepDraft`。
- sinks: React DOM 描画、`localStorage` 読み書き、Cache Storage、`clients.openWindow`、ファイルダウンロード・アップロード。

### S7 コンテナ・デプロイ・開発/ビルド構成

- paths: `Dockerfile`, `compose.yaml`, `compose.prod.yaml`, `compose.dev.yaml`, `vite.config.ts`, `tools/**`, `.github/workflows/**`
- reached by: P5
- input: Docker ビルドコンテキスト、環境変数（`WORKOUT_ALLOWED_ORIGINS`、`WORKOUT_REQUIRE_ALLOWED_ORIGINS`、`HOST`、`PORT`、`DATABASE_PATH`、`BACKUP_DIR`、`VITE_BASE_PATH`）、`bun.lock`。
- invariants:
  - I18 本番コンテナはマルチステージビルドで `--production` 依存とビルド成果物のみ同梱し、非 root の `bun` ユーザーで実行する。Enforced: `Dockerfile`。
  - I19 本番 Compose はホスト側ポート公開を `127.0.0.1:3000:3000` に限定し、`read_only: true`・`cap_drop: [ALL]`・`no-new-privileges:true` で最小権限実行する。Enforced: `compose.yaml`。
  - I20 開発用 Vite サーバーは `.env`・鍵ファイル・`data/`・`backups/`・SQLite ファイルへの静的アクセスを拒否する。Enforced: `vite.config.ts` `server.fs.deny`。
- sinks: コンテナイメージ生成・ポート公開・ボリュームマウント・CI ビルド実行。

## Global invariants

- G1 すべての状態変更（API 経由・復元経由）はサーバー側の TypeBox スキーマおよびドメイン検証を通過し、整数グラム・整数秒・ローカル日付（`YYYY-MM-DD`）の不変条件を維持する。Enforced: `backend/app.ts` `createApp`, `backend/domain/validateState.ts` `validateState`, `backend/db/mutations.ts` `applyMutationBatch`。
- G2 外部オリジンおよび Tailscale Funnel からのリクエストは、API ルート・静的配信を問わず同一の `onRequest` フックで一括検査される。Enforced: `backend/requestSecurity.ts` `registerRequestSecurity`。
