# Playbook: リリース・タグ公開（release）

**絶対原則：GitHub Actions CI（Ubuntu クリーン環境）が `success` になっていないコミットに対して、タグ作成や `gh release create` を実行してはならない。**（`pre-tool-guard.ts` が未通過コミットの `gh release create` を機械的に `deny` する。）

1. **準備とバージョン同期**
   - 作業コピーに未コミットの変更があれば先に独立コミットとして整理する。
   - `package.json`・`README.md`（バッジ・`alt`・本文）・`android/app/build.gradle`（`versionCode` 繰り上げ＋`versionName`）を更新し、`bun run build` で `docs/openapi.json` を同期する。
   - UI や主要導線に変更がある場合は `bun run readme:images` で Hero 画像・デモ GIF を再生成し目視確認する。
2. **ローカル統合ゲート通過**
   - `bun run check:release` を実行し、`check`・`audit:prod`（`bun audit --prod` 0 件）・`build`・`openapi-sync`・`version-sync`・`readme-images`・Playwright E2E 全件の PASS を確認する。
3. **`main` への push と Ubuntu CI 先行確認（必須）**
   - `jj describe -m "chore: prepare release vX.Y.Z"` → `jj new` → `jj bookmark set main -r '@-'` → `jj git push` で `origin/main` へ反映する。
   - `main` push で自動起動する `.github/workflows/ci.yml` の完了を `gh run watch <run-id> --exit-status` で見届け、**対象コミット SHA の CI が `success` になったことを確認してから次へ進む**。
   - CI が失敗した場合は絶対にリリースへ進まず、原因修正 → 再 push → CI `success` を満たしてから続行する。
4. **Android Release APK ビルドと Web `dist/` 復元**
   - `bun run android:release`（`tools/build-android.ts` が JDK 21+ を自動選択）で署名済み APK を生成し、添付用に `workout-log-vX.Y.Z.apk` を用意する。
   - ビルド直後に `bun run build` を再実行して Web 本番向け `dist/` を復元し、`jj status` がクリーンであることを確認する。
5. **GitHub Release 公開と公開後検証**
   - リリースノートは必ず UTF-8（BOM なし）ファイルへ書き出し、`gh release create vX.Y.Z --target main --title "vX.Y.Z" --notes-file <file> <apk>` で公開する（`--notes` 直接渡し禁止）。
   - `jj git fetch` でローカル Jujutsu へタグを同期する。
   - `gh release view vX.Y.Z --json body,assets,targetCommitish` で本文の文字化け・制御文字がないこと、および APK 添付を確認する。
   - タグ起動の `CI` と `Deploy GitHub Pages Demo` の両方が `success` になるまで見届ける。
6. **本番デプロイ（ユーザー明示承認後のみ）**
   - 本番ホストの読み取り専用確認 → SQLite Online Backup 取得 → `tools/deploy-prod.sh`（`-p workout-log`・`compose.prod.yaml`・共有 `.env`・`VERIFY_PUBLIC_ORIGIN=1`）実行 → 公開 HTTPS 疎通・リビジョン永続化・既存サービス正常性を確認する。
