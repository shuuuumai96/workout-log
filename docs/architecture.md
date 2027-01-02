# ソース構成

機能を変更する際は、対象の画面・APIから担当モジュールをたどる。共通化は複数の呼び出し元に必要な処理に限り、機能固有のコードはその機能の近くに置く。

```text
frontend/src/
├── main.tsx                Reactの起動（app/Root.tsxのみ参照）
├── app/                    Root起動・画面の組み立て・ナビゲーション・保存/下書きフィードバック
├── components/             複数機能で共有する純粋なプレゼンテーションUI部品（物理スプリング・ボトムシートドラッグ含む）
├── features/               各機能の公開窓口は index.ts に統一
│   ├── home/               ホーム（今日の実績・7日推移・部位別経過日数・直近記録）
│   ├── record/             日別記録・セット入力・成果表示
│   ├── exercises/          種目選択・登録・管理・標準種目
│   ├── history/            履歴・分析・グラフ
│   ├── timer/              休憩タイマー・通知（Web Push / Androidローカル通知）
│   ├── templates/          テンプレート管理・メニュー表・スケジュールメモ
│   └── settings/           設定・データ管理・保存先切替シート（Android）
├── journal/                Jotai状態管理（記録・表示テーマ）・自動保存・下書き・キャッシュ（index.ts経由で公開）
├── lib/                    HTTP/ローカル/デモトランスポート（api.ts経由）・接続設定・データ移行・ネイティブブリッジ・初期先行取得・日付表示・共通ラベル・ID生成（Jotai/UI非依存）
└── styles/index.css        TailwindとKonstaテーマの読み込み・最小限の共通設定

android/                    Capacitor Android プロジェクト（アダプティブアイコン・権限・ネットワーク設定・Gradle）

backend/
├── server.ts               サーバー起動（app.tsのみ参照）
├── app.ts                  Fastify構成・静的配信・routes/servicesファサード接続
├── errorHandler.ts         業務エラーコードからHTTPステータスへの変換とログ
├── errors.ts               HTTP非依存の業務エラーコード型
├── routes/                 TypeBox入力検証・API登録・HTTPキャッシュ補助（index.ts経由で公開）
├── services/               記録・分析・個別CRUD・バックアップ移行・Web Pushタイマー（index.ts経由で公開）
├── db/                     SQLite初期化・読込・保存・トランザクション（services/からStore経由のみ）
└── domain/                 状態・参照整合性の純粋ドメイン検証・リポジトリポート定義

shared/                     TypeBoxスキーマ・型・計算・記録判定・プレート計算・ウォームアップ・スーパーセット・ホーム概要・履歴クエリ・方針メモ
tests/
├── *.test.ts               API・DB・計算・記録判定
├── helpers/                テスト用データ
└── browser/                実際の画面操作
```

## 依存の向き

- フロントエンドとバックエンドは `shared/` のスキーマと業務計算を使う。`shared/` から画面やバックエンドへ依存させない。
- フロントエンドは `main.tsx` → `app/`（`app/Root.tsx` 経由で起動）→ `features/`（各 `features/<name>/index.ts` 経由のみ）→ `components/`（`lib/`・`shared/`・状態/ルーター非依存）・`journal/`（`journal/index.ts` 経由のみ）・`lib/`（トランスポート内部は `lib/api.ts` 経由のみ、Jotai/UI非依存）の一方向に保ち、`features/<name>/` 間の横方向依存を禁止する。
- バックエンドは `server.ts` / `openapi.ts` → `app.ts` → `routes/`（`routes/index.ts` 経由のみ）・`services/`（`services/index.ts` 経由のみ）→ `db/`（`app.ts` で構成し `domain/repositories.ts` のポート経由で注入）・`domain/`・`errors.ts` の一方向に厳格に分離する。`entry` や `routes/` から `db/`・`domain/` への直接依存、および `services/`・`db/`・`domain/`・`errors.ts` から HTTP/Fastify/TypeBox/`shared/httpStatus.ts` への依存を禁止し、フロントエンド・バックエンド双方の全制約を `.dependency-cruiser.mjs` で機械検証する。
- 記録画面は `Record` が日別の構成と `RecordEditorContext`（React 19 Context + `use()`）を担当し、各種ボトムシート（`SetDetailSheet` / `PlateCalculatorSheet` / `ExerciseHistorySheet` / `SwapExerciseSheet`）は `RecordSheetHost` へ集約する。`RecordExerciseList`・`RecordEmptyState`（`RecordLoadErrorState`）・`RecordDayFooter` が領域別の描画、`ExercisePanel` が種目、`SetRow` がセット行、`SetNumberInput` が入力途中の文字列を担当する。レコード更新ロジックは純粋関数群 `recordMutations.ts` に集約する。
- アプリのJotai `Provider` に、記録データ、保存状態、入力プレビュー、表示テーマを保持する。ヘッダーは保存状態を、各画面は細粒度セレクタ（`exercisesAtom` 等）で必要なデータだけを購読する。入力途中の文字列やフォーカスは各コンポーネントで管理する。
- `recordPreviewAtoms.ts` は空フォームと保存対象の入力を区別し、競合解決・強制再読込時はプレビューを原子的に破棄する。`journal/` 内は `journalCoreAtoms.ts`（基底/派生Atomとプレビュー基底）・`journalTransitions.ts`（`saved`/キャッシュ/プレビューの同期状態遷移）・`undoToastAtoms.ts`（削除直後の一時的な復元トースト状態と `useUndoableAction`）・`snapshotSlices.ts`（スライス合成）・`draftStorage.ts`（構造検証付き下書き保存と遅延書き込みキュー）・`recordDayAtoms.ts`（日別取得・LRU管理・`useRecordDay`）・`journalBootstrapAtoms.ts`（初期読込とキャッシュ整合）・`journalAtoms.ts`（編集キューと保存）・`journalRecoveryAtoms.ts`（競合解決と下書き再開）・`viewResource.ts` / `viewCache.ts` / `useCachedResource.ts`（読み取りビューキャッシュ・共通遅延永続化スロット `createDeferredStorageSlot`・ルート先読み・`useViewResource`・`useStoredDrafts`）・`journalPersistence.ts`（API読み書き）・`JournalLifecycle.tsx`（自動保存予約と離脱監視）へ責務別に分離し、`journal/index.ts` のみを公開する。
- 履歴・分析画面は `AnalysisContext`（React 19 Context）で期間・単位・タブ状態を共有し、純粋なチャート幾何計算は `chartGeometry.ts`、`HistoryChart.tsx` は用途別の `OverviewBarChart` / `ExerciseTrendChart` を遅延読込チャンクとして公開する。ホーム概要集計は `shared/homeOverview.ts`、履歴ページネーションと前回リンク解決は `shared/historyQuery.ts`、分析全体ビュー集計リデューサーは `shared/analytics.ts`（`reduceAnalyticsOverview`）で SQLite・ローカル／デモ双方の計算規則を統一する。テンプレート一覧の集約は `lib/templateCatalog.ts`、ローカル/デモ状態の整合性検証は `lib/snapshotIntegrity.ts`、保存先切替の安全確認フローは `features/settings/connectionWorkflow.ts` に集約し、フロントエンドの設計原則は [ADR-0003](adr/0003-frontend-composition-and-data-integrity.md) に記録する。
- 種目別の完了条件は `shared/exerciseRules.ts`、セットの数値制約は `shared/setFields.ts` に置く。API・記録フォームは共通の定義を参照し、画面の列名と表示形式は各機能が持つ。
- SQLiteの正規化テーブル定義は `backend/db/schema.ts`（Drizzle ORM）、SQL側のドメイン判定式は `backend/db/sqlRules.ts`、リビジョン管理は `RevisionLedger.ts`、セット二表横断読取は `SetTableGateway.ts`、チャンク分割は `sqliteBatches.ts`、マテリアライズド集計は `backend/db/linkMetrics.ts`、読み取りは `viewQueries.ts` / `historyQueries.ts` / `analyticsQueries.ts`、書き込みは `patchMutation.ts` / `backupStore.ts` / `resourceStore.ts` へ目的別に分離し、外部には `backend/db/store.ts` のみを公開する。ドメイン層の値オブジェクト・ファーストクラスコレクション・ポリシー（継承禁止・委譲のみ・完全コンストラクタ）および層分離方針は `docs/adr/`（ADR-0001・ADR-0002）に記録する。
- `RecordControls` が日付と表示単位の操作を、`RestTimer` がタイマーの表示を担当する。`App` が `Record` の `timerSlot` へ `RestTimer` を注入して組み立て、計時・種目別レスト時間優先・通知判定は純粋モジュール `restTimerEngine.ts` と `useRestTimer` で管理する。メニュー表はホーム用の `HomeMenuBoard` と記録画面用の `RecordMenuBoardSheet` へ分離する。記録画面は初めて開いたときにマウントし、その後は画面を切り替えてもタイマーが続くように隠して保持する。
- 設定画面は記録の取得中も表示し、テーマ変更と書き出しを操作できる。復元は現在のリビジョンが必要なため、記録の読み込み後に有効にする。

## スタイルと生成物

画面部品は [Konsta UI](https://konstaui.com/react/installation) のiOSテーマに統一する。ナビゲーションは `Navbar` / `Tabbar`、操作は `Button` / `Segmented` / `Chip`、一覧は `List` / `ListItem`、入力フォームは `ListInput` を使う。配置にはTailwind CSSを使い、部品の色・枠・角丸を画面ごとのCSSで作り直さない。

共通CSSは `styles/index.css` だけに置く。フレームワークの読み込み、ネイティブHTML要素の既定値、固定ヘッダーを避けるスクロール位置、スクロール抑止、動きを減らす設定に限る。追加CSSで標準部品を上書きする前に、その部品のpropsとTailwindユーティリティで対応できるか確認する。

セット詳細は `components/BottomSheet` のネイティブ `dialog` で開く。モーダル中の背景操作・フォーカス移動の抑止、Escape・背景タップによる終了、元のボタンへのフォーカス復帰に加え、`components/useSheetDrag`・`components/springPhysics` による 1:1 ドラッグ追従・境界ラバーバンド・慣性投影・割り込み可能スプリングを担当する（`prefers-reduced-motion: reduce` 時はクロスフェードへフォールバック）。外観はTailwindの配置とKonstaの部品を使う。

`dist/`、`test-results/`、`data/`、`backups/`、`android/app/build/` は生成物・実行時データであり、ソースへ混ぜない。既存のDBやバックアップはファイル整理の対象にしない。`docs/openapi.json` はAPI仕様の生成成果物として管理する。

初回の起動は [README](../README.md)、開発・テスト・Androidビルドコマンドは [開発・運用ガイド](development.md) を参照する。

### Android アプリ版（オフライン完結とサーバー接続）

Android アプリ版（`VITE_ANDROID_APP=true` + Capacitor）は `lib/connectionConfig.ts` で保存先モード（`local` 既定 / `server`）とサーバー URL を管理する。`local` モードでは `lib/inMemoryApiEngine.ts` と IndexedDB ストア（`lib/localStore.ts`）を用いてサーバーなしで全 API をインプロセス完結させ、`server` モードでは `CapacitorHttp` 経由で既存 Fastify API へ接続する。保存先切替時のデータコピーは `lib/connectionTransfer.ts` が移行先の現在リビジョン照合と事前件数確認を経て `POST /api/v1/import/backup` で実行する。ネイティブ機能（ローカル通知・ハプティクス・共有シート・ステータスバー・Android 戻るボタン）は `lib/nativeBridge.ts` に集約し、Web 版では安全にフォールバックする。

### 日常の保存とスコープ付き取得

ブラウザはHTML読み込み段階の独立チャンク（`lib/earlyFetchBoot.ts` → `lib/earlyFetch.ts`）で `GET /api/v1/bootstrap` と初期ルートAPIを先行取得し、種目・テンプレート・設定マスターと表示範囲データ（`/api/v1/home`・`/api/v1/record-day`・`/api/v1/history`・`/api/v1/analytics/overview`・`/api/v1/analytics/exercise-detail`）を並列ロードする。初期表示後は2段階のアイドルウォームアップとナビゲーション時の事前取得で遷移待ちを抑える。編集時は変更行の旧値・新値と冪等キー `mutation_id` を `POST /api/v1/mutations` へ送り、1つの即時トランザクションで対象行だけを検証・更新して `revision` を進める。競合（HTTP 409）時は `POST /api/v1/mutations/inspect` で対象ID・日付の最新値だけを取得して比較・再適用できる。全データの置換はバックアップ復元（`POST /api/v1/import/backup`）のみが行う。
