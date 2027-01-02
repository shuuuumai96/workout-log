# エンジニアリング原則（Workout Log 適用版）

作業中の設計判断・実装方針に迷ったときは、以下の 8 原則に立ち返ります。

> 出典: 本原則体系は Lauren Tan（`@poteto`）氏の `pstack`（`cursor/plugins`, MIT License）および講演 _"All Code Is Slop (Except Mine)"_ の設計思想を参考に、Workout Log 向けに独自整理したものです。詳細は [../ATTRIBUTION.md](../ATTRIBUTION.md) を参照してください。

1. **証拠ベースの検証（Prove It Works）**
   「直した」「動いた」は、変更した実行面（型チェック・単体テスト・API・ローカルエンジン・実ブラウザ E2E）の実行結果で裏付けてから宣言します。

2. **追加前の削除（Subtract Before You Add）**
   新機能や抽象化を足す前に、不要な分岐・死コード・古い互換処理を削除して構造を単純化します（本リポジトリでは後方互換レイヤーを残しません）。

3. **最小変更と単純さ（Laziness Protocol）**
   今の要件を満たす最小差分・浅い構造・単一の真実の源（SSOT）を選びます。予防的な抽象化や将来用の設定層を作りません。

4. **根本原因の修正（Fix Root Causes）**
   症状の隠蔽、エラーの握りつぶし、Lint / 型チェックの無効化を禁止します。再現してから根本原因を直し、回帰テストで固定します。

5. **検証可能な単位への分割（Sequence Work into Verifiable Units）**
   大きな変更は独立にテスト・`jj describe` できる小さな垂直スライスに刻み、各単位の検証通過を確認してから次へ進みます。

6. **振る舞いと境界のテスト（Test Behavior, Not Implementation）**
   内部実装の詳細ではなく、外部契約・異常注入（`QuotaExceededError`・破損 JSON 等）・プラットフォーム分岐・SQLite/ローカル両エンジンのパリティをテストします。

7. **コンテキスト保護（Guard the Context Window）**
   大規模な調査や独立サブタスクはサブエージェントへ委譲し、メインコンテキストは設計・統合・最終検証に集中させます。

8. **教訓の構造化（Encode Lessons in Structure）**
   繰り返し起きるミスは自然言語の注意書きを増やす前に、型・Lint・依存ルール・ライフサイクルフック・回帰テストという決定的な仕組みへ昇格させます。
