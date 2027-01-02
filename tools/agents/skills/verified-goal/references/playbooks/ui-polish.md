# Playbook: UI・操作性・見た目改善（ui-polish）

1. **関連スキルの確認**
   - 画面設計・モバイル操作性・モーションに関わる場合は、`.agents/skills/` の `apple-design` / `mobile-native` / `impeccable` 等も参照する。
2. **操作制約の確認**
   - 入力時のフォーカス喪失・スクロール位置ずれ・タイマー動作停止・日本語 UI・ライト／ダーク両テーマ追従を壊さない。
3. **最小差分で改善**
   - Konsta UI 標準コンポーネントと Tailwind CSS を優先し、共通 CSS は最小限に留める。
4. **実ブラウザ検証**
   - `bun run build` && `bun run test:ui` を実行し、以下を確認する。
     - 0 件・1 件（最小カード高さ）・末尾要素で親の `overflow-hidden` / `content-visibility` による見切れがなくタップ可能であること
     - 320px / 390px 幅およびライト／ダーク両テーマで崩れがないこと
     - アニメーション変更時は `reducedMotion: 'no-preference'` でも遷移後の DOM 状態が正常であること
5. **記録**
   - `jj describe -m "fix: ..."` または `feat: ...` → `jj new` で記録する。
