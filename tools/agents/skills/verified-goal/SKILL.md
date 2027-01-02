---
name: verified-goal
description: >-
  Guides autonomous /goal runs and everyday feature, bug-fix, refactor, and
  UI-polish tasks in Workout Log with automatic playbook routing, engineering
  principles, evidence-based verification, and clean Jujutsu commits.
---

# Verified Goal（Workout Log 自律開発スキル）

1 行の依頼や `/goal` 実行でも、自動で「分類 → 原則適用 → 検証単位ごとの実装・記録 → 証拠ベース完了」の順に完走させるための手順書です。ユーザーにテンプレート記入や検証コマンドの列挙を求めません。

## 実行パイプライン

1. **自動分類（Playbook 選択）**
   依頼内容を次の 5 種類に分類し、該当ファイルを読みます（複合する場合は主目的から順に適用）。
   - 新機能・仕様追加 → [references/playbooks/feature.md](references/playbooks/feature.md)
   - 不具合・回帰修正 → [references/playbooks/bug-fix.md](references/playbooks/bug-fix.md)
   - 構造整理・重複削減 → [references/playbooks/refactor.md](references/playbooks/refactor.md)
   - UI・操作性・見た目改善 → [references/playbooks/ui-polish.md](references/playbooks/ui-polish.md)
   - リリース・タグ公開 → [references/playbooks/release.md](references/playbooks/release.md)

2. **原則と境界の確認**
   [references/principles.md](references/principles.md) の 8 原則を判断基準にします。
   - 追加する前に不要コードや古い分岐を削除できるか確認する。
   - 変更を「独立して検証・記録できる小さな単位」へ分割する。
   - 広域の読み取り調査や独立タスクはサブエージェントへ委譲し、メインコンテキストを肥大させない。

3. **検証単位ごとの実装ループ**
   各単位ごとに以下を繰り返します。
   1. 最小差分で実装・テスト追加を行う（`AGENTS.md` 規約を遵守）。
   2. 該当する検証コマンドを実行し、通過ログを確認する。
   3. `jj describe -m "<type>: <english summary>"` → `jj new` でローカル記録し、必要な検証がすべて通過していれば `main` ブックマークを更新して `jj git push --bookmark main` で `origin` の `main` へ共有できます。

4. **証拠ベースの完了確認**
   [references/verification-matrix.md](references/verification-matrix.md) と変更ファイルを照合し、必要な検証をすべて実行してから完了報告します。
   報告には必ず **変更内容・実行した検証と結果・未確認事項・`jj` 記録状況** を簡潔に含めます。

5. **安全停止の条件**
   次の場合は応急処置やチェック無効化で押し切らず、完了済み内容・原因仮説・次の一手を報告して停止します。
   - 同一の検証失敗が 3 回試しても収束しない場合
   - `AGENTS.md` の「事前確認が必要な事項」（データ意味変更、破壊的公開 API 変更、既存データ破棄、本番デプロイなど）に該当する場合

## 帰属・出典

本スキルは、Lauren Tan（`@poteto`）氏による `pstack`（`cursor/plugins`, MIT License）および講演 _"All Code Is Slop (Except Mine)"_ の設計思想を参考に、Workout Log 向けに独自構築したものです。詳細は [ATTRIBUTION.md](ATTRIBUTION.md) を参照してください。
