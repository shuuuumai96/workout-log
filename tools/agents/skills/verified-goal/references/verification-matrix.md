# 変更領域別 検証マトリクス

変更したファイルパスに応じて、完了前に以下の検証を必ず実行します。

| 変更領域                                                                         | 必須コマンド                                  | 追加の境界チェック項目                                                                                                  |
| :------------------------------------------------------------------------------- | :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| すべてのコード・テスト・設定変更                                                 | `bun run check`                               | `lint:correctness`, `lint:readability`, `lint:deps`, `lint:tailwind`, `format:check`, `typecheck`, `test` がすべて PASS |
| `backend/db/` または `frontend/src/lib/inMemoryApiEngine.ts` / `localQueries.ts` | `bun test tests/query-adapter-parity.test.ts` | SQLite 側とローカルエンジン側の出力一致                                                                                 |
| `backend/routes/`・`backend/schemas/`・`backend/openapi.ts`                      | `bun run build`                               | `docs/openapi.json` の更新・差分整合                                                                                    |
| `frontend/src/`・CSS・ルーティング・`frontend/index.html`・`vite.config.ts`      | `bun run build` && `bun run test:ui`          | 0 件・1 件・320px / 390px 幅でのクリップ確認、モーション変更時は `reducedMotion: 'no-preference'`                       |
| ストレージ・IndexedDB・SW・通信処理                                              | `bun run test`（異常注入含む）                | `QuotaExceededError`・破損 JSON・壊れた HTTP 応答で既存データを空上書きしない                                           |
| Web Share / Notification / Clipboard / Capacitor                                 | `bun run test`                                | モバイル PWA（`coarse`）・PC PWA（`fine`）・実行時拒否・Android ネイティブの 4 分岐                                     |
| リリース・タグ・バージョン更新前                                                 | `bun run check:release`                       | README・docs・OpenAPI・バージョン表記・README 画像の鮮度整合                                                            |

## Stop フックとの役割分担

`.agents/hooks.json` の `Stop` フックは、コード変更がある場合に自動で以下を検査します。

- `bun run check`（約 5.5 秒）
- UI 関連ファイル変更時の `test-results/.last-run.json` 鮮度・合否
- API 関連ファイル変更時の `docs/openapi.json` 鮮度

上記フックは最終防波堤であり、開発中は上記の全条件を能動的に実行して結果を確認します。

## クロスプラットフォーム確認（Windows / macOS）

- パス比較や出力解析は `\` と `/` の両方を許容し、`node:path` の OS 依存区切りに依存させない。
- Windows PowerShell で `gh release` を扱う場合は必ず `--notes-file` を使用する。
- Playwright E2E のブラウザ指定は環境変数 `PLAYWRIGHT_CHANNEL`（Docker 内は空文字）で切り替える。
