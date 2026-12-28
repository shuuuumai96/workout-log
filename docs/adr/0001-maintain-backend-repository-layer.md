# バックエンドの層分離とリポジトリ契約を単一 SQLite 実装でも維持する

バックエンドの永続化実装は SQLite（`backend/db/store.ts`）のみであり、テストもインメモリ SQLite を利用している。それでも本プロジェクトでは、業務ロジック層（`backend/services/`）およびドメイン層（`backend/domain/`）から SQLite・Drizzle の実装詳細を完全に切り離すため、`backend/domain/repositories.ts` のリポジトリ契約と `.dependency-cruiser.mjs` による一方向依存の機械検証を維持する。

## 検討した選択肢

- **リポジトリ契約と薄いサービスラッパーを廃止し、ドメイン／サービスモジュールから直接 SQLite を扱う案**：クエリ追加時の変更ファイル数は減るが、業務ロジック層と永続化実装が結合し、層構造の独立性と見通しの良さが損なわれるため不採用とした。

## 影響

- 新しいクエリや永続化操作を追加する際は `backend/domain/repositories.ts`・`backend/db/store.ts`・該当サービスへ宣言を通す必要がある。
- 一方で、永続化層への依存漏洩は `.dependency-cruiser.mjs` で機械的に遮断され続け、将来のアーキテクチャレビューでも本リポジトリ層・層分離の廃止は提案対象外とする。
