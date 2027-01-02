# 出典・帰属表記（Attribution）

`verified-goal` スキルは、`pstack` の公式配布物そのものではなく、以下の公開知見・設計思想を参考に **Workout Log（Bun / TypeScript / Jujutsu / Playwright）向けに独自に構築・記述したスキル** です。

## 参考元

- **著者**: Lauren Tan（`@poteto`）
- **プラグイン / スキル集**: `pstack`（`cursor/plugins` リポジトリ）
  - URL: https://github.com/cursor/plugins/tree/main/pstack
- **関連講演**: _"All Code Is Slop (Except Mine)"_（AI Engineer CODE 2026）
  - 逆信頼ピラミッド（コードベース制約・静的解析・自動検証を上位に置き、人間レビュー負担を減らす設計思想）、プレイブック／原則の分離構造、証拠ベースの検証手順を参考にしています。
- **参考元のライセンス**: MIT License

## 本リポジトリでの扱い

- `tools/agents/skills/verified-goal/` 配下の各ファイルは、本リポジトリ固有の規約（`AGENTS.md`、Jujutsu、`bun run check`、`bun run test:ui`、`docs/openapi.json` 等）に合わせて独自に構成・執筆しています。
- 参考元プロジェクトの MIT License に基づく著作権表示および許諾表示を以下に記載します。

---

## MIT License（参考元 `pstack`）

```text
MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
