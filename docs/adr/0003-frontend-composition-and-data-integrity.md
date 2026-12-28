# フロントエンドのデータ完全性・深いモジュール設計・React 19 コンポジション原則

フロントエンドでは [ADR-0001](./0001-maintain-backend-repository-layer.md) の層境界（`.dependency-cruiser.mjs`）と [ADR-0002](./0002-backend-oo-domain-design.md) の「データ破壊駆動・委譲優先・汎用寄せ集めの禁止」を引き継ぎ、記録の正確性・データ保全と React 19 コンポーネントの保守性を両立するため、以下の設計原則を採用する。

1. **ローカル永続化・バックアップ取込の単一整合性ゲート**：IndexedDB / デモ状態・バックアップ復元（`importBackup`）・ローカル mutation（`applyMutation`）はすべて `frontend/src/lib/snapshotIntegrity.ts` の検証を通過させる。非負整数リビジョン・実在カレンダー日付・数値範囲・プロトタイプ汚染禁止・ID / `local_date` 一意性・外部キー参照整合性・実施済みセットの必須入力を検査し、破損データによる既存ストアの上書きを拒否する。ローカル非同期書き込みは `inMemoryApiEngine.ts` の直列キューで順序を保証する。
2. **純粋状態機械・純粋ドメイン操作と React の分離**：時刻・同期・破壊的操作を伴うフローは React / DOM / ストレージから独立した純粋モジュールへ切り出し、単体テストで境界値・レース条件・不正遷移を直接検証する。
   - 休憩タイマー：`features/timer/restTimerEngine.ts`（時刻注入による状態遷移、同期済み種目別レスト時間優先、Service Worker 通知重複抑止）
   - 記録編集：`features/record/recordMutations.ts`（セッション・種目・セットの不変更新と境界・孤立参照ガード）
   - 保存先切替：`features/settings/connectionWorkflow.ts`（不正 URL・未確認の下書き破棄・事前確認なしの上書きコピーを構造的に防ぐ判別共用体状態機械）
   - 下書き・キャッシュ：`journal/draftStorage.ts` の構造検証、`journal/viewResource.ts` の共通読み取りキャッシュ、`resetJournalCaches()` によるインフライト・先行取得・キャッシュの完全初期化
3. **モジュール境界と初期チャンクの純粋性**：`lib/earlyFetch.ts` は副作用を持たない純粋 API とし、起動時の先行取得実行は `lib/earlyFetchBoot.ts` のみに隔離する。ブラウザ初期チャンクへ `@sinclair/typebox` などのランタイム依存を混入させない。`ApiTransport`（HTTP / ローカル / デモ）の 3 アダプタ境界は維持し、書き出しも `exportJson` へ統一する。
4. **React 19 コンポジションによるプロップス整理と明示的バリアント**：
   - 真偽値フラグやモード文字列による肥大化を避け、用途別の明示的コンポーネント（`HomeMenuBoard` / `RecordMenuBoardSheet`、`OverviewBarChart` / `ExerciseTrendChart`、`RecordEmptyState` / `RecordLoadErrorState`、`SettingsActionRow` / `SettingsInfoRow`）へ分ける。
   - 深いバケツリレーは React 19 の `<Context value>` + `use()`（`RecordEditorContext`・`AnalysisContext`）で整理し、高頻度で変化する選択状態 ID は `React.memo` 境界を守るため狭い props のまま保つ。
   - 単一利用の `renderX` props や行単位の重複シートを避け、`children` / `ReactNode` スロット（`timerSlot`・`menuBoard`）および一覧外へのリフトアップ（`SetDetailSheet`・`PlateCalculatorSheet`）を用いる。
   - `AnalysisShared` のような汎用寄せ集めモジュールを作らず、責務名で配置する。

## 検討した選択肢

- **フロントエンドにもクラスベースの値オブジェクト階層を全面導入する案**：Jotai ストア・React 再レンダリング比較・IndexedDB 構造化複製との変換コストが高く、既存の `shared/` 型および `React.memo` と噛み合わないため不採用とした。代わりに不変プレーン型＋単一整合性ゲート（`snapshotIntegrity.ts`）＋判別共用体状態機械で同等のデータ完全性を確保する。
- **`ApiTransport` 3 アダプタや `.dependency-cruiser.mjs` のファサード境界を簡略化する案**：Web・Android オフライン完結・デモ環境の切り替え容易性と層の一方向依存が崩れるため不採用とした。

## 影響

- データ破壊駆動の単体テスト（`tests/frontend-data-integrity.test.ts`・`tests/journal-sync-state-machine.test.ts`・`tests/rest-timer-engine.test.ts`・`tests/connection-workflow.test.ts`・`tests/record-day.test.ts`）を本番と同じ公開境界に対して維持し、テスト専用の分岐実装を残さない。
- `components/` は `lib/`・`shared/`・状態管理へ依存しない純粋 UI 層（`useDismissibleLayer.ts` 含む）として維持する。
