# Playbook: 新機能・仕様追加（feature）

1. **仕様・既存実装の確認**
   - 関連する `docs/requirements.md`・`docs/basic-design.md`・`docs/detailed-design.md` と既存コードを確認し、既存機構の流用可否を判断する。
2. **データ契約・型を先に定義**
   - 共通型・単位変換・計算ロジックは `shared/` へ配置し、API スキーマは TypeBox を正本とする。
3. **追加前の整理（Subtract）**
   - 今回の変更と重なる不要な分岐や重複コードがあれば先に整理する。
4. **検証単位ごとの実装**
   - 最小のエンドツーエンド単位から実装し、正常系・異常系・境界条件（パリティ・ストレージ異常・プラットフォーム分岐）のテストを同時追加する。
   - 1 単位ごとに `bun run check`（必要なら `bun run build` / `bun run test:ui`）を通して `jj describe` → `jj new` で記録する。
5. **ドキュメント整合・完了確認**
   - 仕様や画面・API に変更があれば関連 `docs/` を更新し、`verification-matrix.md` の全検証通過を証拠として報告する。
