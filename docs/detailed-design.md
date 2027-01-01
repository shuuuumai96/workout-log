# Workout Log 詳細設計書（内部設計書）

本書は、[要件定義書](requirements.md)および[基本設計書](basic-design.md)で定義された外部仕様を実現するための **開発者視点の内部構造・物理DB設計・API詳細・アルゴリズム・異常系処理・トレーサビリティ** を定義する。

- フィールド単位の TypeBox スキーマ定義は [`shared/schemas.ts`](../shared/schemas.ts)、Drizzle ORM スキーマは [`backend/db/schema.ts`](../backend/db/schema.ts)、DDL・マイグレーションは [`backend/db/migrations.ts`](../backend/db/migrations.ts)、機械可読な HTTP 契約は [OpenAPI](openapi.json) を正本とする。
- モジュールのディレクトリ配置とスタイル規約の要約は [ソース構成](architecture.md) を参照する。

---

## 1. プログラム構造と状態管理設計

### 1.1 レイヤー構成と依存方向

```mermaid
flowchart TB
  subgraph Frontend["Frontend (React 19 / Vite / Jotai / Konsta UI / SVG Charts)"]
    App["app/\nルーティング・遷移制御・保存/下書きフィードバック"]
    Features["features/\nhome / record / exercises / history / timer / templates / settings"]
    Components["components/\n共有プレゼンテーションUI部品（物理スプリング・ボトムシートドラッグ含む）"]
    Journal["journal/ (index.ts 経由で公開)\nJotai Atom・テーマ・自動保存・下書き・競合・キャッシュ"]
    Lib["lib/\nHTTP/ローカル/デモトランスポート・接続設定・移行・ネイティブブリッジ・日付・ラベル・OS共有・ID生成・ログ"]
  end

  subgraph Shared["Shared (純粋 TypeScript / 外部I/O非依存)"]
    Schemas["schemas.ts / setFields.ts / httpStatus.ts / apiPaths.ts"]
    Domain["domain.ts / exerciseRules.ts / recordContent.ts / storagePrecision.ts"]
    Logic["analytics.ts / workoutMerge.ts / journalChanges.ts / analysisExport.ts / personalBest.ts / plateCalculator.ts / superset.ts / programNote.ts"]
  end

  subgraph Backend["Backend (Bun / Fastify 5 / Drizzle ORM / bun:sqlite)"]
    Server["server.ts / app.ts\n静的配信・OpenAPI・エラーハンドラ"]
    Sec["requestSecurity.ts\nHost / Origin / CSP / Cache-Control"]
    Routes["routes/ (index.ts 経由で公開)\nviews / resources / analytics / transfer / push\n(共通: responses / httpCache)"]
    Services["services/ (index.ts 経由で公開)\njournal / analytics / resources / transfer / pushTimer / pushProtocol"]
    DB["db/\nstore / schema / migrations / sqlRules / RevisionLedger / SetTableGateway / sqliteBatches / viewQueries / historyQueries / analyticsQueries / patchMutation / backupStore / resourceStore / linkMetrics / pushTimers / codecs"]
    BackendDomain["domain/\nrepositories / values/* / collections/* / policies/*"]
    CLI["backup.ts\nSQLite Online Backup CLI"]
  end

  SQLite[("SQLite (WAL)")]

  App --> Features
  App --> Journal
  Features --> Components
  Features --> Journal
  Features --> Lib
  Journal --> Lib
  Frontend --> Shared

  Server --> Sec
  Server --> Routes
  Routes --> Services
  Services --> DB
  Services --> BackendDomain
  DB --> BackendDomain
  BackendDomain --> Shared
  Backend --> Shared
  DB --> SQLite
  CLI --> SQLite
```

※ 依存方向は `.dependency-cruiser.mjs` で機械検証する（`shared/` からアプリ層への依存禁止、フロントエンドの `lib/`・`components/`・`journal/`・`features/`・`app/`・`main.tsx` 間の逆流禁止・`components/` から `lib/` や `shared/` への依存禁止・`journal/` や `features/<name>/` 内部ファイルへの直接参照禁止・`features/` 間の横方向依存禁止、`backend/domain/` → インフラ禁止、`backend/db/` → 上位層・HTTP/TypeBox 禁止、`backend/services/` → `routes/`・DB内部/ORM 直接参照禁止、`backend/routes/` → `db/`・`domain/` 直接参照および `routes/` 同士の横方向依存禁止）。

### 1.2 フロントエンド状態管理と端末ストレージ

| 領域           | 実装モジュール                                                                                                                                    | 責務・保持方針                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 記録・保存状態 | `frontend/src/journal/journalCoreAtoms.ts` / `journalTransitions.ts` / `journalBootstrapAtoms.ts` / `journalAtoms.ts` / `journalRecoveryAtoms.ts` | マスターデータ、作業用スライス、同期状態遷移、送信キュー、保存状態（8種）、初期読込、競合解決・下書き再開・エラー状態を Jotai Atom で責務別に管理。 |
| 入力プレビュー | `frontend/src/journal/recordPreviewAtoms.ts`                                                                                                      | 新規追加された空の実施種目・空セットをメモリ上のみに保持し、`withoutNewEmptyRecords` で空データの永続化を防ぐ。                                     |
| 自動保存監視   | `frontend/src/journal/JournalLifecycle.tsx`                                                                                                       | 起動時の `/bootstrap` 取得、700ms デバウンス自動保存、`visibilitychange` 即時送信、`beforeunload` 離脱警告、`online` 自動再試行を担当。             |
| 画面固有状態   | 各 `features/*` コンポーネント                                                                                                                    | 入力途中の文字列・フォーカス（`NumberInput`）、重量/時間表示単位（`Record`）、検索文字列・フィルタ等はコンポーネント内に閉じる。                    |
| 記録画面常駐   | `frontend/src/app/App.tsx`                                                                                                                        | `/record` を初回表示後に `<div hidden={!recordVisible}>` でマウント維持し、画面遷移中も `RestTimer` / `useRestTimer` の計測を継続させる。           |

#### 端末ストレージキー一覧（`localStorage` / `sessionStorage` / `IndexedDB`）

| ストレージ       | キー / DB 名                         | モジュール                | 用途・フォーマット                                                                                                                             |
| ---------------- | ------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `localStorage`   | `workout-log-draft:<ISO8601>:<uuid>` | `draftStorage.ts`         | 未送信下書き（`version: 3`, `updatedAt`, `mutationId`, `changes`, `sent?`, `sentMutationId?`）。通常 250ms デバウンス、異常/離脱時は即時書込。 |
| `localStorage`   | `workout-log-bootstrap:v2`           | `bootstrapCache.ts`       | `/bootstrap` の ETag 付きキャッシュ（アイドル時遅延書込、容量逼迫時は下書き優先で退避削除）。                                                  |
| `localStorage`   | `workout-log-home:v2`                | `viewCache.ts`            | `/home` の ETag 付きキャッシュ。                                                                                                               |
| `localStorage`   | `workout-log-history:v2`             | `viewCache.ts`            | `/history` の ETag 付きキャッシュ。                                                                                                            |
| `localStorage`   | `workout-log-record-day:v2`          | `viewCache.ts`            | `/record-day` の ETag 付きキャッシュ（最大30日分の作業キャッシュと併用）。                                                                     |
| `localStorage`   | `workout-log-analytics-overview:v2`  | `viewCache.ts`            | `/analytics/overview` の既定3か月分 ETag 付きキャッシュ。                                                                                      |
| `localStorage`   | `workout-log.theme`                  | `journal/themeAtoms.ts`   | 表示テーマ（`system` / `light` / `dark`）。                                                                                                    |
| `localStorage`   | `workout-log-rest-seconds:v1`        | `useRestTimer.ts`         | 休憩タイマーの設定秒数（1〜86,400、既定 180）。                                                                                                |
| `localStorage`   | `workout-log-connection-config:v1`   | `lib/connectionConfig.ts` | Android アプリ版の保存先設定（`mode: 'local' \| 'server'`, `serverUrl`）。メモリキャッシュ併用。                                               |
| `IndexedDB`      | `workout-log-local-v1`               | `lib/localStore.ts`       | Android オフライン完結モードの全データスナップショット（`{ revision, state }`）。参照整合性検証および直列書込キュー付き。                      |
| `sessionStorage` | `workout-log-chunk-reload`           | `app/Root.tsx`            | `vite:preloadError` 発生時の単発リロード抑止フラグ。                                                                                           |

### 1.3 Android アプリ版（Capacitor）の内部設計

- **トランスポート切替（`lib/api.ts`）**: `DEMO_MODE` 時は `demoTransport`、Android の `local` モード時は `localTransport`（`inMemoryApiEngine.ts` + IndexedDB `localStore.ts`）、`server` モードおよび Web 版では `platformTransport` へ動的に切り替える。`localTransport` と `demoTransport` は `inMemoryApiEngine.ts` を共有し、ストレージバックエンドのみ差し替える。
- **ネイティブ HTTP 通信（`lib/platformTransport.ts`）**: Android から外部サーバー URL へ接続する際は `CapacitorHttp` 経由でリクエストすることで、WebView の `Origin` / `Sec-Fetch-Site` 自動付与を避け、既存サーバー（`backend/requestSecurity.ts`）のセキュリティ設定を緩めずに通信する。
- **保存先切替とデータ移行（`lib/connectionTransfer.ts` / `features/settings/ConnectionSheet.tsx`）**: 「今の記録をコピーして移行」時は、移行元の全期間バックアップ JSON 取得と移行先の `GET /api/v1/bootstrap` による最新リビジョン取得を並列実行し、`POST /api/v1/import/backup`（`confirm: false`）で事前検証・件数確認後、`confirm: true` でトランザクション置換してから接続設定と全キャッシュを切り替えて再読込する。
- **ネイティブ機能ブリッジ（`lib/nativeBridge.ts`）**: ローカル通知（`@capacitor/local-notifications`、チャンネル `workout-rest-timer`）、ハプティクス（`@capacitor/haptics`）、キャッシュ書出＋共有シート（`@capacitor/filesystem` + `@capacitor/share`）、テーマ連動ステータスバー（`@capacitor/status-bar`）、Android 戻るボタン（`@capacitor/app`）を集約し、Web 環境では安全に no-op またはフォールバックする。
- **流体ボトムシート（`components/springPhysics.ts` / `components/useSheetDrag.ts`）**: Pointer Events の 1:1 ドラッグ追従、境界ラバーバンド、指数減衰プロジェクション、速度引き継ぎ・割り込み対応の解析的スプリングを `requestAnimationFrame` で駆動する（`prefers-reduced-motion: reduce` 時はクロスフェードへフォールバック）。

---

## 2. データベース物理設計

### 2.1 SQLite 初期化・PRAGMA 設定

`backend/db/store.ts` は起動時に保存先ディレクトリを作成（`:memory:` 除く）して `bun:sqlite` を開き、`backend/db/migrations.ts` の `initializeDatabase` で以下を実行する。

| PRAGMA / 設定               | 値                 | 目的                                                                                       |
| --------------------------- | ------------------ | ------------------------------------------------------------------------------------------ |
| `PRAGMA foreign_keys`       | `ON`               | 外部キー整合性を常に強制する（DDL 上は `ON DELETE NO ACTION`）。                           |
| `PRAGMA journal_mode`       | `WAL`              | 読み書きの並行性向上とクラッシュ耐性の確保。                                               |
| `PRAGMA synchronous`        | `NORMAL`           | WAL モードにおける安全な永続性と書き込み性能の両立。                                       |
| `PRAGMA busy_timeout`       | `5000` (ms)        | 一時的なロック競合時の自動待機。                                                           |
| `PRAGMA temp_store`         | `MEMORY`           | 一時テーブル・ソート領域をメモリ上に配置。                                                 |
| `PRAGMA cache_size`         | `-16000` (16MiB)   | ページキャッシュ容量の確保。                                                               |
| `PRAGMA mmap_size`          | `67108864` (64MiB) | メモリマップ I/O による読み取り高速化。                                                    |
| `PRAGMA defer_foreign_keys` | `ON` (書込Tx内)    | `BEGIN IMMEDIATE` トランザクション内で日付入替等の順序依存を緩和し、コミット時に検証する。 |

### 2.2 スキーマバージョンと事前集計テーブル整合

- `migrations`: 現行バージョン `CURRENT_SCHEMA_VERSION = 3`（既存 DB に `exercises.setting_note` 列がなければ起動時に `ALTER TABLE` で追加）。
- `meta`: 初期行 `('revision', '0')`、および `('link_metrics_version', '2')`、`('vapid_jwk', '<JWK JSON>')` を保持。
- 起動時チェック: `meta['link_metrics_version'] !== '2'` または `COUNT(workout_exercises) !== COUNT(link_metrics)` の場合、`rebuildLinkMetrics(db)` を自動実行して `link_metrics` を全再構築する。

### 2.3 物理テーブル定義（全13テーブル）

#### 1. `exercises`（種目マスター）

| 物理列名          | SQLite 型 | NULL     | 制約 / 変換・格納ルール                                                                               |
| ----------------- | --------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `id`              | `TEXT`    | NOT NULL | `PRIMARY KEY`（UUID v4）                                                                              |
| `name`            | `TEXT`    | NOT NULL | 1〜120 文字                                                                                           |
| `muscle_group`    | `TEXT`    | NOT NULL | 1〜40 文字                                                                                            |
| `equipment`       | `TEXT`    | NOT NULL | `barbell` / `dumbbell` / `smith_machine` / `machine` / `cable` / `bodyweight` / `assisted` / `cardio` |
| `tracking_type`   | `TEXT`    | NOT NULL | `strength` / `cardio`                                                                                 |
| `uses_assistance` | `INTEGER` | NOT NULL | 真偽値（`0` / `1`）                                                                                   |
| `is_favorite`     | `INTEGER` | NOT NULL | 真偽値（`0` / `1`）                                                                                   |
| `is_archived`     | `INTEGER` | NOT NULL | 真偽値（`0` / `1`）。`DELETE /api/v1/exercises/:id` で `1` に更新                                     |
| `setting_note`    | `TEXT`    | NOT NULL | 0〜4,000 文字（既定 `''`）。種目ごとの固定セッティングメモ                                            |
| `created_at`      | `TEXT`    | NOT NULL | UTC ISO 8601                                                                                          |
| `updated_at`      | `TEXT`    | NOT NULL | UTC ISO 8601                                                                                          |

#### 2. `workout_sessions`（日別記録 / API名: `workouts`）

| 物理列名     | SQLite 型 | NULL     | 制約 / 格納ルール                 |
| ------------ | --------- | -------- | --------------------------------- |
| `id`         | `TEXT`    | NOT NULL | `PRIMARY KEY`（UUID v4）          |
| `local_date` | `TEXT`    | NOT NULL | `UNIQUE`（実在日付 `YYYY-MM-DD`） |
| `notes`      | `TEXT`    | NOT NULL | 0〜4,000 文字                     |
| `created_at` | `TEXT`    | NOT NULL | UTC ISO 8601                      |
| `updated_at` | `TEXT`    | NOT NULL | UTC ISO 8601                      |

#### 3. `workout_exercises`（実施種目）

| 物理列名       | SQLite 型 | NULL     | 制約 / 格納ルール                 |
| -------------- | --------- | -------- | --------------------------------- |
| `id`           | `TEXT`    | NOT NULL | `PRIMARY KEY`（UUID v4）          |
| `session_id`   | `TEXT`    | NOT NULL | `REFERENCES workout_sessions(id)` |
| `exercise_id`  | `TEXT`    | NOT NULL | `REFERENCES exercises(id)`        |
| `order_index`  | `INTEGER` | NOT NULL | 0 以上の整数                      |
| `rest_seconds` | `INTEGER` | NOT NULL | 1〜86,400 の整数（既定 180）      |
| `notes`        | `TEXT`    | NOT NULL | 0〜4,000 文字                     |
| `created_at`   | `TEXT`    | NOT NULL | UTC ISO 8601                      |
| `updated_at`   | `TEXT`    | NOT NULL | UTC ISO 8601                      |

#### 4. `strength_sets` / 5. `cardio_sets`（セット実績：同一列構成、種目の `tracking_type` で格納先を分離）

| 物理列名              | SQLite 型 | NULL     | 制約 / 変換・格納ルール                               |
| --------------------- | --------- | -------- | ----------------------------------------------------- |
| `id`                  | `TEXT`    | NOT NULL | `PRIMARY KEY`（UUID v4）                              |
| `workout_exercise_id` | `TEXT`    | NOT NULL | `REFERENCES workout_exercises(id)`                    |
| `set_index`           | `INTEGER` | NOT NULL | 0 以上の整数                                          |
| `weight_g`            | `INTEGER` | NULL     | `Math.round(weight_kg * 1000)`（0〜10,000,000 g）     |
| `reps`                | `INTEGER` | NULL     | 0〜10,000                                             |
| `assistance_g`        | `INTEGER` | NULL     | `Math.round(assistance_kg * 1000)`（0〜10,000,000 g） |
| `rir`                 | `INTEGER` | NULL     | 0〜10                                                 |
| `set_type`            | `TEXT`    | NOT NULL | `normal` / `warmup` / `drop`                          |
| `is_completed`        | `INTEGER` | NOT NULL | 真偽値（`0` / `1`）                                   |
| `duration_seconds`    | `INTEGER` | NULL     | 0〜604,800 秒                                         |
| `distance_m`          | `INTEGER` | NULL     | `Math.round(distance_km * 1000)`（0〜10,000,000 m）   |
| `incline_value`       | `REAL`    | NULL     | 0〜100（整数スケーリングなし）                        |
| `incline_unit`        | `TEXT`    | NOT NULL | `%` / `degrees`                                       |
| `notes`               | `TEXT`    | NOT NULL | 0〜4,000 文字                                         |
| `created_at`          | `TEXT`    | NOT NULL | UTC ISO 8601                                          |
| `updated_at`          | `TEXT`    | NOT NULL | UTC ISO 8601                                          |

#### 6. `link_metrics`（実施種目ごとの事前集計テーブル、`WITHOUT ROWID`）

| 物理列名                          | SQLite 型 | NULL     | 格納内容                                                            |
| --------------------------------- | --------- | -------- | ------------------------------------------------------------------- |
| `local_date`                      | `TEXT`    | NOT NULL | 複合PK (1)：セッションの `local_date`                               |
| `order_index`                     | `INTEGER` | NOT NULL | 複合PK (2)：実施種目の `order_index`                                |
| `workout_exercise_id`             | `TEXT`    | NOT NULL | 複合PK (3) 兼 UNIQUE：対象実施種目ID                                |
| `session_id`                      | `TEXT`    | NOT NULL | セッションID                                                        |
| `exercise_id`                     | `TEXT`    | NOT NULL | 種目ID                                                              |
| `has_notes`                       | `INTEGER` | NOT NULL | 実施種目メモ非空フラグ（`0`/`1`）                                   |
| `total_sets`                      | `INTEGER` | NOT NULL | 全セット数                                                          |
| `input_sets`                      | `INTEGER` | NOT NULL | `hasSetInput` を満たすセット数                                      |
| `completed_sets`                  | `INTEGER` | NOT NULL | `is_completed = 1` のセット数                                       |
| `incomplete_input_sets`           | `INTEGER` | NOT NULL | 入力あり・未完了のセット数                                          |
| `non_warmup_completed_sets`       | `INTEGER` | NOT NULL | 非ウォームアップかつ完了セット数                                    |
| `non_warmup_completed_volume_g`   | `INTEGER` | NOT NULL | `Σ(weight_g * reps)`（通常重量種目のみ）                            |
| `non_warmup_completed_max_g`      | `INTEGER` | NULL     | 最大 `weight_g`（通常重量種目のみ）                                 |
| `non_warmup_completed_1rm_x40g`   | `INTEGER` | NOT NULL | 最大 `weight_g * (40 + reps)`（読出時に `40,000` で除算して kg 化） |
| `non_warmup_completed_reps`       | `INTEGER` | NOT NULL | 非ウォームアップ完了セットの合計回数                                |
| `non_warmup_completed_distance_m` | `INTEGER` | NOT NULL | 有酸素の合計距離（m）                                               |
| `non_warmup_completed_duration_s` | `INTEGER` | NOT NULL | 有酸素の合計時間（秒）                                              |

#### 7〜13. その他テーブル（テンプレート・設定・運用補助）

| テーブル             | 列定義                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workout_templates`  | `id TEXT PK`, `name TEXT NOT NULL`, `description TEXT NOT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`                                                                 |
| `template_exercises` | `id TEXT PK`, `template_id TEXT NOT NULL FK`, `exercise_id TEXT NOT NULL FK`, `order_index INT NOT NULL`, `target_sets INT NOT NULL`, `target_reps INT NOT NULL`, `notes TEXT NOT NULL` |
| `settings`           | `key TEXT PK`（0〜120文字、`__proto__` 禁止）, `value TEXT NOT NULL`（0〜4,000文字）。方針・スケジュールメモ（`program_note_title` / `program_note_body`）等を格納                      |
| `applied_mutations`  | `id TEXT PK`（`mutation_id`）, `revision INTEGER NOT NULL`, `applied_at_ms INTEGER NOT NULL`（7日超で自動削除）                                                                         |
| `push_timers`        | `endpoint TEXT PK`, `fire_at_ms INTEGER NOT NULL`（最大32件維持）                                                                                                                       |
| `meta`               | `key TEXT PK`, `value TEXT NOT NULL`                                                                                                                                                    |
| `migrations`         | `version INTEGER PRIMARY KEY`                                                                                                                                                           |

### 2.4 インデックス定義一覧

| テーブル             | インデックス名                         | 対象列・条件                                                              | 目的                                     |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------- |
| `applied_mutations`  | `applied_mutations_time`               | `(applied_at_ms)`                                                         | 7日超過レコードの期限切れ削除            |
| `exercises`          | `exercises_muscle_cover`               | `(muscle_group, id, tracking_type, equipment, uses_assistance)`           | 部位フィルタ時のカバリング読取           |
| `exercises`          | `exercises_id_cover`                   | `(id, tracking_type, equipment, uses_assistance, name)`                   | 種目JOINのカバリング読取                 |
| `workout_sessions`   | `workout_sessions_date_cover`          | `(local_date, id, (TRIM(notes) != ''))`                                   | カレンダー・履歴の日付範囲スキャン高速化 |
| `workout_exercises`  | `workout_exercises_session_order`      | `(session_id, order_index)`                                               | 日別記録の種目順取得                     |
| `workout_exercises`  | `workout_exercises_exercise`           | `(exercise_id)`                                                           | 種目変更・履歴検索時の参照取得           |
| `strength_sets`      | `strength_sets_exercise`               | `(workout_exercise_id, set_index)`                                        | 実施種目ごとのセット順取得               |
| `cardio_sets`        | `cardio_sets_exercise`                 | `(workout_exercise_id, set_index)`                                        | 実施種目ごとのセット順取得               |
| `link_metrics`       | `link_metrics_id` (UNIQUE)             | `(workout_exercise_id)`                                                   | ID指定での差分更新                       |
| `link_metrics`       | `link_metrics_session`                 | `(session_id, has_notes, input_sets, completed_sets)`                     | ホーム・カレンダーのセッション状態集計   |
| `link_metrics`       | `link_metrics_exercise_date`           | `(exercise_id, local_date)`                                               | 分析画面の種目別・日付範囲集計           |
| `link_metrics`       | `link_metrics_completed_date`          | `(local_date) WHERE completed_sets > 0`                                   | 完了記録日の日付範囲集計                 |
| `link_metrics`       | `link_metrics_exercise_completed_date` | `(exercise_id, local_date DESC, completed_sets) WHERE completed_sets > 0` | 各種目の直近完了記録（前回値）検索       |
| `template_exercises` | `template_exercises_template`          | `(template_id)`                                                           | テンプレート明細取得                     |
| `push_timers`        | `push_timers_fire_at`                  | `(fire_at_ms)`                                                            | 起動時復旧・件数上限超過時の最古削除     |

### 2.5 数値スケーリング・丸め規約

`shared/storagePrecision.ts` と `backend/db/codecs.ts` が入出力変換を統一する。

- `weight_kg`・`assistance_kg`: `scale = 1000`（整数グラム `weight_g` / `assistance_g`）
- `distance_km`: `scale = 1000`（整数メートル `distance_m`）
- `duration_seconds`: `scale = 1`（整数秒）
- `toStorageUnits(v, scale) = Math.round(v * scale)`、`roundToStorage(v, scale) = Math.round(v * scale) / scale`
- 差分比較および永続化の直前に `normalizePatch` / `normalizeSetValues` で保存精度へ揃えることで、DB往復後の浮動小数点誤差による誤競合を防ぐ。

---

## 3. API 詳細仕様

### 3.1 共通 HTTP 仕様

- **ベースパス**: `/api/v1`
- **検証設定（Fastify / Ajv）**: `coerceTypes: false`、`removeAdditional: false`、全エンティティで `additionalProperties: false`（未知フィールドや暗黙型変換を拒否）。
- **リクエストボディ上限**: 既定 `10 MiB`（`10 * 1024 * 1024` bytes）。`POST /api/v1/import/backup` のみ `32 MiB`。
- **タイムアウト**: `requestTimeout: 120,000 ms`、`connectionTimeout: 30,000 ms`、`headersTimeout: 15,000 ms`。
- **ビュー応答キャッシュ（`createRevisionViewCache`）**:
  - リビジョン単位のインメモリ LRU キャッシュ（最大 64 エントリ、リビジョン変化で全破棄）。
  - 応答に `ETag: "<revision>"` および `Vary: Accept-Encoding` を付与。`If-None-Match` 一致時は `304 Not Modified` を返す。
  - 非圧縮サイズ `>= 1,024` bytes の場合、`Accept-Encoding` に応じて Brotli（`br`、品質 4）または gzip（`Z_BEST_SPEED`）で圧縮して返す。
- **静的配信キャッシュ（`dist/index.html` 存在時）**:
  - `/assets/*`: `public, max-age=31536000, immutable`（`preCompressed: true` により Brotli / gzip 事前圧縮配信）
  - `index.html`, `sw.js`: `no-cache`
  - その他静的ファイル: `public, max-age=86400`

### 3.2 エンドポイント一覧

#### システム・ビュー・差分更新

| メソッド | パス                        | 主なパラメータ / ボディ                                                                                                      | 成功応答 / キャッシュ                                |
| -------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET`    | `/api/v1/health`            | なし                                                                                                                         | `200 { status: "ok", schema_version: 3 }`            |
| `GET`    | `/api/v1/openapi.json`      | なし                                                                                                                         | `200` OpenAPI 3.x JSON                               |
| `GET`    | `/api/v1/bootstrap`         | なし                                                                                                                         | `200 BootstrapResponse` / `304` (ETag+br/gzip)       |
| `GET`    | `/api/v1/home`              | Query: `today?`, `month?` (`YYYY-MM`)                                                                                        | `200 HomeOverviewResponse` / `304` (ETag+br/gzip)    |
| `GET`    | `/api/v1/record-day`        | Query: `date`（必須 `YYYY-MM-DD`）                                                                                           | `200 RecordDayResponse` / `304` (ETag+br/gzip)       |
| `GET`    | `/api/v1/exercise-context`  | Query: `date`（必須）, `exercise_id`（必須 UUID）                                                                            | `200 ExercisePreviousContext` / `304` (ETag+br/gzip) |
| `GET`    | `/api/v1/workouts-calendar` | Query: `month`（必須 `YYYY-MM`）                                                                                             | `200 WorkoutCalendarResponse` / `304` (ETag+br/gzip) |
| `GET`    | `/api/v1/history`           | Query: `start?`, `end?`, `exercise_id?`, `muscle?`, `completion?`, `q?`, `cursor?`, `until_date?`, `limit?` (1..200, 既定40) | `200 HistoryPageResponse` / `304` (ETag+br/gzip)     |
| `POST`   | `/api/v1/mutations`         | Body: `{ mutation_id: uuid, before: State, after: State }`                                                                   | `200 { revision }` / `409 ConflictErrorResponse`     |
| `POST`   | `/api/v1/mutations/inspect` | Body: `MutationInspectRequest`（対象ID・日付・設定キーのスコープ）                                                           | `200 { revision, current: State }`                   |

#### 個別リソース CRUD（6系統：`exercises`, `workouts`, `workout-exercises`, `workout-templates`, `template-exercises`, `sets`）

| メソッド | パス                                 | 概要・特記事項                                                                           |
| -------- | ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/<collection>`               | 一覧取得。`/api/v1/sets` のみ Query `workout_exercise_id?` による絞り込み対応。          |
| `GET`    | `/api/v1/<collection>/:id`           | 単一取得（不在時は `404`）。                                                             |
| `POST`   | `/api/v1/<collection>`               | 新規作成（内部で UUID `mutation_id` を採番し `applyMutations` を呼ぶ）。                 |
| `PATCH`  | `/api/v1/<collection>/:id`           | 部分更新（`id`・`created_at` 除く。`template_exercises` 以外は `updated_at` 自動更新）。 |
| `DELETE` | `/api/v1/<collection>/:id`           | 削除。`exercises` は `is_archived = true` に更新。親削除時は子行を同一Txで連鎖削除。     |
| `POST`   | `/api/v1/workouts/:id/exercises`     | 指定日別記録配下への実施種目作成補助。                                                   |
| `POST`   | `/api/v1/workout-exercises/:id/sets` | 指定実施種目配下へのセット作成補助。                                                     |

#### 分析・データ移行・Web Push タイマー

| メソッド | パス                                | 主なパラメータ / ボディ                                                               | 成功応答                                                     |
| -------- | ----------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `GET`    | `/api/v1/analytics/summary`         | Query: `exercise_id?`, `start?`, `end?`, `muscle?`, `completion?`（既定 `completed`） | `200 AnalyticsPoint[]` / `304` (ETag+br/gzip)                |
| `GET`    | `/api/v1/analytics/overview`        | Query: `start?`, `end?`, `muscle?`                                                    | `200 AnalyticsOverviewResponse` / `304` (ETag+br/gzip)       |
| `GET`    | `/api/v1/analytics/exercise-detail` | Query: `exercise_id`（UUID、必須）                                                    | `200 AnalyticsExerciseDetailResponse` / `304` (ETag+br/gzip) |
| `GET`    | `/api/v1/analytics/exercises/:id`   | Path: `id`（UUID）                                                                    | `200 AnalyticsPoint[]` / `304` (ETag+br/gzip)                |
| `GET`    | `/api/v1/export/backup.json`        | なし                                                                                  | `200 Backup` (`attachment`, br/gzip)                         |
| `GET`    | `/api/v1/export/analysis.json`      | Query: `start?`, `end?`                                                               | `200 AnalysisExport` (`attachment`, br/gzip)                 |
| `POST`   | `/api/v1/import/backup`             | Body: `{ backup: Backup, confirm: boolean, revision: int }`（上限 32 MiB）            | `200 { counts, revision }`                                   |
| `GET`    | `/api/v1/push/vapid-public-key`     | なし                                                                                  | `200 { publicKey: string }`                                  |
| `PUT`    | `/api/v1/push/timer`                | Body: `{ endpoint: string(1..2048), fireAtMs: int }`                                  | `200 { scheduled: true }`                                    |
| `POST`   | `/api/v1/push/timer/cancel`         | Body: `{ endpoint: string(1..2048) }`                                                 | `200 { scheduled: false }`                                   |

### 3.3 エラーレスポンス形式とエラーコード一覧

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "他の端末またはタブで記録が更新されています。",
    "details": []
  },
  "conflict": {
    "revision": 42,
    "current": {
      "exercises": [],
      "workouts": [],
      "workout_exercises": [],
      "sets": [],
      "workout_templates": [],
      "template_exercises": [],
      "settings": {}
    }
  }
}
```

※ `conflict` フィールドは `POST /api/v1/mutations` の競合（HTTP 409）時のみ付与される。

| エラーコード       | HTTP ステータス       | 主な発生条件                                                                                                                     | クライアント側の扱い                                                            |
| ------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `VALIDATION_ERROR` | `400` / `404` / `413` | Ajv スキーマ違反、業務検証エラー（不正日付・参照切れ・完了必須値不足・`DomainError` 404）、バックアップ復元 32 MiB 超過（`413`） | エラーメッセージ表示。復元は操作欄に表示。                                      |
| `FORBIDDEN`        | `403`                 | 許可外 Host・別オリジン更新・`sec-fetch-site` 違反・Tailscale Funnel 検出                                                        | 保存失敗として扱う。                                                            |
| `NOT_FOUND`        | `404`                 | 存在しない `/api/*` パスへのアクセス                                                                                             | エラー扱い。                                                                    |
| `CONFLICT`         | `409`                 | 行単位楽観ロック不一致、同一日付重複、インポート/復元時のリビジョン不一致                                                        | 自動保存停止→競合解決UI（比較・採用・再適用）。インポート時は最新状態を再取得。 |
| `INTERNAL_ERROR`   | `500`                 | 予期しない例外（サーバーログへ詳細出力し、クライアントには汎用文言を返す）                                                       | `saveFailed` 遷移、下書き保持。                                                 |

---

## 4. 主要処理フロー・シーケンス設計

### 4.1 起動・スコープ付きデータ取得

1. HTML 読み込み段階の独立チャンク（`lib/earlyFetchBoot.ts` / `lib/earlyFetch.ts`、ビルド時に `index.html` 先頭へ昇格）が `localStorage` のキャッシュ済みリビジョンから `If-None-Match` を組み立て、`GET /api/v1/bootstrap` と初期ルート API（`/home`, `/record-day`, `/history`, `/analytics/overview`）を React/UI バンドル読込と並列で先行開始する。
2. `app/Root.tsx`（`initializeApp`）が先行 fetch を引き継ぎつつ初期ルートのビュー・チャンク（分析画面時は `AnalysisPage` / `HistoryChart`）をプリロードする。デモ用トランスポート（`demoTransport.ts`）は動的 `import()` で本番初期バンドルから分離する。
3. `JournalLifecycle` が `GET /api/v1/bootstrap` を同期（`304` ならローカルキャッシュ維持、更新時は新しい日別スライスを保持）し、初期表示後に2段階のアイドルウォームアップ（ホーム・当日記録 → 履歴一覧）を実行する。各画面はナビゲーション時の事前取得とオンデマンド取得を組み合わせる（記録画面は `/record-day` と最大30日分の LRU キャッシュ、履歴画面は `/history` のカーソルページネーション、分析画面は全体概況 `/analytics/overview` と種目別詳細 `/analytics/exercise-detail`）。

### 4.2 編集・自動保存・行単位楽観ロック・冪等性

```mermaid
sequenceDiagram
  autonumber
  actor User as 利用者
  participant UI as Record / Jotai
  participant LS as localStorage (Outbox)
  participant API as POST /api/v1/mutations
  participant DB as SQLite (BEGIN IMMEDIATE)

  User->>UI: セット入力・編集
  UI->>UI: isSetRecorded() で完了自動判定
  UI->>LS: 変更差分 + mutation_id を書込 (250msデバウンス)
  Note over UI: 編集停止後 700ms 待機 (visibilitychange時は即時)
  UI->>API: { mutation_id, before, after }
  API->>DB: BEGIN IMMEDIATE + PRAGMA defer_foreign_keys = ON
  DB->>DB: applied_mutations で mutation_id 検索
  alt 既に適用済み (再送)
    DB-->>API: 保存済み revision を返却
    API-->>UI: 200 { revision }
  else 未適用
    DB->>DB: 対象ID/日付/設定キーの現在行のみ読込
    DB->>DB: 現在行 == before を照合 + 日付一意性確認
    alt 不一致 (他端末更新あり)
      DB-->>API: ROLLBACK + 対象スコープ最新値
      API-->>UI: 409 { error, conflict: { revision, current } }
      UI->>LS: 下書きを即時永続化
      UI-->>User: 「保存競合」表示・自動保存停止
    else 一致
      DB->>DB: 器具変更時のセット完了再計算・テーブル移動
      DB->>DB: 参照整合性・完了必須項目検証
      DB->>DB: 子→親順で削除 / 親→子順でUpsert / link_metrics更新
      DB->>DB: revision++ / applied_mutations記録 (7日超削除)
      DB-->>API: COMMIT
      API-->>UI: 200 { revision }
      UI->>LS: 送信済み差分を下書きから除去
      UI-->>User: 「保存済み」表示
    end
  end
```

- **ネットワーク断時の自動リトライ**: `journalPersistence.ts` は `ApiError` 以外の通信失敗時に同じ `mutation_id` で1回即時再送する。それでも失敗した場合は `offline` または `saveFailed` へ遷移し、下書きを保持して `online` イベント時に再試行する。
- **送信中の追加編集**: 送信中（`sending`）に利用者が続けて入力した場合、送信中差分（`sent` / `sentMutationId`）と新規差分（`changes`）を分離保持し、応答完了後に後続差分を再送信する。

### 4.3 保存競合の解決と下書き復旧

1. **編集中競合の解決（`JournalFeedback.tsx` / `reviewConflictAtom` / `resolveConflictAtom`）**:
   - 利用者が「最新の記録と比較」を押下すると、`POST /api/v1/mutations/inspect` で対象スコープの最新サーバー値を取得する。
   - `applyJournalChanges(..., true)` と `reconcileReapply`（`shared/workoutMerge.ts`：削除済み親参照の下書きからの復元＋同日ワークアウトの自動統合）で再適用案を生成し、差分を画面表示する。
   - 「サーバーの値を採用」選択時はローカル差分を破棄し、「自分の変更を再適用」選択時は新しい `mutation_id` を採番して最新状態ベースの差分を送信キューへ積む。
2. **再読込後の下書き復旧（`app/DraftNotice.tsx` / `resumeDraftAtom`）**:
   - `ready && !dirty` かつ `localStorage` に `workout-log-draft:*` が残存する場合に通知を表示する。
   - 「下書きを再開」押下時は `POST /api/v1/mutations/inspect` で最新状態を取得し、`sent` がサーバーに反映済みなら打ち消したうえで `changes` を適用する。適用不能な場合は「下書きをファイルに保存（`workout-draft.json`）」で退避できる。

### 4.4 記録日の移動・統合（`shared/workoutMerge.ts`）

- **移動先が空の場合**: 対象 `workout_sessions` の `local_date` と `updated_at` を更新する（`applyMutationBatch` 内で日付衝突を避けるため、変更対象セッションを一旦削除してから再挿入する）。
- **移動先に既存記録がある場合（`mergeWorkout`）**:
  1. **事前検証**: `target.notes` と `source.notes` を `\n\n` で結合（空文字は除外）し、同一種目の実施種目メモも同様に結合する。いずれかが 4,000 文字を超える場合は状態を変更せず `MERGED_NOTES_TOO_LONG` で中止する。
  2. **実施種目の移動・統合**: `source` の実施種目を `order_index` 昇順で走査する。
     - `target` に同一 `exercise_id` がない場合：`session_id` を `target.id` へ変更し、`order_index` を `target` の最大値 + 1 から連番採番する。
     - `target` に同一 `exercise_id` がある場合（複数ブロック存在する場合は最小 `order_index` のブロックを選択）：`source` 側のセットを `set_index` 昇順で `target` 側ブロック末尾（最大 `set_index` + 1〜）へ移設し、セットID・入力値・メモを保持したまま `source` 側実施種目を削除する。
  3. `source` の `workout_sessions` 行を削除し、`target.updated_at` を更新する。

### 4.5 実施済み判定・分析集計・算出式アルゴリズム

- **種目区分判定（`shared/exerciseRules.ts`）**: 厳密に以下の優先順で評価する。
  1. `tracking_type === 'cardio'` → `cardio`
  2. `uses_assistance === true` → `assisted`
  3. `equipment === 'bodyweight'` → `bodyweight`
  4. 上記以外 → `weighted`
- **完了条件（`missingSetInput`）**:
  - `weighted`: `weight_kg !== null` かつ `reps !== null && reps > 0`
  - `assisted`: `assistance_kg !== null` かつ `reps !== null && reps > 0`
  - `bodyweight`: `reps !== null && reps > 0`
  - `cardio`: `duration_seconds !== null && duration_seconds > 0`
- **分析集計（`backend/db/queries.ts`, `shared/analytics.ts`）**:
  - `set_type === 'warmup'` は除外し、`hasSetInput(set)` を満たすセットを対象とする。完了フィルタ既定値は `completed`。
  - 通常重量種目の 1RM は `link_metrics.non_warmup_completed_1rm_x40g` に `weight_g * (40 + reps)` として整数格納し、取得時に `/ 40000` で `kg` へ戻すことで丸め誤差を排除する。
  - 速度 `km / (seconds / 3600)`、ペース `(seconds / 60) / km` は `km > 0 && seconds > 0` でない場合 `null`（画面表示 `—`）。ペースは `s = Math.round(pace * 60)` から `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒/km` へ整形する。

### 4.6 JSON バックアップ 2段階復元

- **JSON バックアップ復元（`backend/services/transfer.ts`, `backend/db/mutations.ts`）**:
  - `schema_version === 1`・Ajv・`validateState`・`revision` を検証。`confirm: true` で `replaceFullBackupState` を `BEGIN IMMEDIATE` + `PRAGMA defer_foreign_keys = ON` で実行し、全データテーブルと `applied_mutations` を削除→正規化挿入→`rebuildLinkMetrics`→コミット→`ANALYZE` を行う。失敗時は自動ロールバックし既存データを保全する。

### 4.7 休憩タイマー・Web Push 通知・Service Worker

- **計時・スリープ復帰（`frontend/src/features/timer/useRestTimer.ts`）**:
  - 開始時に `end = Date.now() + remaining * 1000` を保持し、秒境界の `setTimeout` および `visibilitychange(visible)` 時に `Math.max(0, Math.ceil((end - Date.now()) / 1000))` を再計算する。
  - 0 秒到達時は 4,000 ms 間 `finished` 状態を維持し、Web Audio（880 Hz → 1318.5 Hz 三角波チャイム）と `navigator.vibrate([200, 100, 200])` を再生後、設定秒数へ戻す。
- **Web Push 予約・SSRF 対策（`backend/services/pushTimer.ts`）**:
  - VAPID 鍵（EC `prime256v1`）を `meta['vapid_jwk']` へ永続化し、ES256 JWT（有効期限 12 時間）で送信する。
  - `validatePushEndpoint`: 長さ ≤ 2048、`https:` 限定、ポート・認証情報なし、非ルートパス、ホスト名は `.googleapis.com`, `.google.com`, `.push.apple.com`, `.push.services.mozilla.com`, `.notify.windows.com` のいずれかに限定する。
  - `fireAtMs` は `[now - 5s, now + 24h + 60s]` の整数に制限。`push_timers` は最大 32 件（超過時は最古を削除）。サーバー起動時に 60 秒以上過去の予約を破棄し、残りを再スケジュールする。
  - クライアント側は SW からの `{ type: 'workout-rest-timer-pushed' }` メッセージを監視し、Push 予約済み時は 1,500 ms 待機して未着の場合のみローカル通知へフォールバックする（重複通知防止）。
- **Service Worker キャッシュ戦略（`frontend/public/sw.js`）**:
  - キャッシュ名 `workout-static-v9`（本番ビルドのみ登録）。同一オリジン `GET` のみ対象とし、`/api/*` は対象外。
  - アプリシェル（`/`, `/record`, `/record/exercises`, `/history`, `/settings`, `/exercises`, `/templates`）および公開アイコン・マニフェスト：Stale-While-Revalidate。
  - ハッシュ付きビルド資材（`/assets/*.(js|css|wasm)`）：Cache-First。

---

## 5. セキュリティ実装・SQLite オンラインバックアップ内部仕様

### 5.1 リクエストセキュリティ（`backend/requestSecurity.ts`）

- 全リクエストへ以下を付与：`Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'; object-src 'none'`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`。`/api/*` へ `Cache-Control: no-store`。
- 許可ホスト判定：ループバック（`localhost`, `127.0.0.1`, `[::1]`）または環境変数 `WORKOUT_ALLOWED_ORIGINS`（カンマ区切り）に含まれるオリジンのホストのみ許可。`tailscale-funnel-request: ?1` は無条件 `403`。
- 更新系メソッド（`GET` / `HEAD` / `OPTIONS` 以外）：`sec-fetch-site` が `cross-site` / `same-site` の場合、または `origin` ヘッダーが許可オリジンと不一致の場合は `403` を返す。

### 5.2 SQLite オンラインバックアップ内部仕様（`backend/backup.ts`）

1. `DATABASE_PATH`（既定 `data/workout.db`）を読み取り専用（`readOnly: true`）で開く。
2. 必須10テーブルの存在、`migrations` 行数 ≥ 1、`meta['revision']` が非負整数文字列であることを検証（不一致時はエラー終了）。
3. `BACKUP_DIR`（既定 `backups/`）をパーミッション `0o700` で作成し、一時ディレクトリ `.workout-backup-*` 内の `backup.db` へ `node:sqlite` の Online Backup API（`backup(source, pending)`）で書き出す。
4. ファイルパーミッションを `0o600` に設定後、`workout-<ISO日時>-<UUID>.db` へアトミックリネームし、保存先パスを標準出力へ出す。`finally` で一時ディレクトリ削除と DB クローズを必ず行う。

---

## 6. トレーサビリティマトリクス

| 要件ID         | 機能ID / 画面ID                      | 主要 API / モジュール                                                                                                                 | 主な検証テスト                                                                                                                                     |
| -------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-01          | FN-01, FN-06 / SCR-01, SCR-03        | `GET /home`, `GET /workouts-calendar`, `Home.tsx`, `ExerciseSelection.tsx`                                                            | `tests/home-overview.test.ts`, `tests/browser/navigation.spec.ts`                                                                                  |
| FR-02          | FN-06, FN-09 / SCR-03, SCR-06        | `exercises` CRUD, `exerciseCatalog.ts`, `ExerciseLibrary.tsx`, `exerciseRules.ts`                                                     | `tests/exercise-catalog.test.ts`, `tests/api.test.ts`                                                                                              |
| FR-03, FR-04   | FN-02, FN-05 / SCR-02                | `GET /record-day`, `GET /exercise-context`, `Record.tsx`, `recordContent.ts`, `domain.ts`                                             | `tests/record-content.test.ts`, `tests/record-day.test.ts`, `tests/set-validation.test.ts`, `tests/domain.test.ts`, `tests/browser/record.spec.ts` |
| FR-05          | FN-04 / SCR-02, IF-02                | `/push/*`, `useRestTimer.ts`, `pushTimer.ts`, `frontend/public/sw.js`                                                                 | `tests/push-timer.test.ts`, `tests/service-worker.test.ts`                                                                                         |
| FR-06, NFR-02  | FN-14 / 全画面共通                   | `POST /mutations`, `POST /mutations/inspect`, `mutations.ts`, `journalAtoms.ts`, `journalRecoveryAtoms.ts`, `draftStorage.ts`         | `tests/journal-changes.test.ts`, `tests/draft-storage.test.ts`, `tests/store.test.ts`, `tests/api.test.ts`, `tests/browser/record.spec.ts`         |
| FR-07          | FN-03 / SCR-02                       | `shared/workoutMerge.ts`, `MoveWorkoutSheet.tsx`                                                                                      | `tests/move-workout.test.ts`                                                                                                                       |
| FR-08          | FN-07, FN-08 / SCR-04                | `GET /history`, `GET /analytics/overview`, `GET /analytics/exercise-detail`, `History.tsx`, `AnalysisPage.tsx`, `shared/analytics.ts` | `tests/notebook.test.ts`, `tests/analytics-insights.test.ts`, `tests/browser/notebook.spec.ts`                                                     |
| FR-10, NFR-01  | FN-11, FN-13, FN-15 / SCR-05, BAT-01 | `/export/backup.json`, `/import/backup`, `backend/backup.ts`, `mutations.ts`                                                          | `tests/backup.test.ts`, `tests/api.test.ts`, `tests/browser/settings.spec.ts`                                                                      |
| FR-11          | FN-11 / SCR-05                       | `GET /export/analysis.json`, `shared/analysisExport.ts`, `platformExport.ts`                                                          | `tests/analysis-export.test.ts`, `tests/browser/settings.spec.ts`                                                                                  |
| FR-12, NFR-03  | FN-10 / SCR-02, SCR-05               | `journal/themeAtoms.ts`, `Record.tsx`, `Settings.tsx`                                                                                 | `tests/browser/screenshots.spec.ts`, `tests/browser/settings.spec.ts`                                                                              |
| NFR-05, NFR-06 | 全API / 運用                         | `requestSecurity.ts`, `app.ts`, `docs/openapi.json`                                                                                   | `tests/security.test.ts`, `tests/api.test.ts`                                                                                                      |

API 変更時は `bun run openapi`（または `bun run build`）で `docs/openapi.json` を更新する。検証コマンドの実行手順は [開発・運用ガイド](development.md) を参照する。
