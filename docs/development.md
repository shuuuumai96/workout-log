# 開発・運用ガイド

[READMEに戻る](../README.md)

コードを変更する人と、自分のサーバーで運用する人向けの手順です。手元のPCで試すだけなら、READMEの起動手順を使ってください。以下のコマンドはリポジトリのルートで実行します。

## 開発環境を起動する

### Docker Composeで開発する（推奨）

macOS・Windowsでは Docker Desktop、Linuxでは Docker Engine と Compose プラグインを使えます。**ホストへの Bun や Node.js、テスト用ブラウザのインストールは不要です。**

```sh
docker compose -f compose.dev.yaml up --build
```

[http://127.0.0.1:5173/](http://127.0.0.1:5173/) を開きます。ホストのソースディレクトリをコンテナへマウントし、`node_modules` と開発用 SQLite はコンテナ専用の名前付きボリューム（`dev-node-modules`・`dev-data`）へ分離しています。

- ホストでコードを編集すると Vite が画面を更新し、Fastify が自動で再起動します。
- `bun.lock` が更新された場合は、コンテナ起動時に自動で依存関係を同期します。
- 停止は `Ctrl+C` です。バックグラウンドで起動したい場合は `-d` を付け、停止時は `docker compose -f compose.dev.yaml down` を実行します。

`ERR_CONNECTION_REFUSED` が出る場合は、`docker compose -f compose.dev.yaml ps -a` で `api` と `web` の状態を確認してください。起動後も接続できない場合は、`docker compose -f compose.dev.yaml logs api web` でエラーを確認できます。

#### Lint・テスト・ビルド・依存関係の更新（Docker 完結）

開発サーバーを起動したまま、あるいはワンショット実行（`run --rm`）で、すべての開発コマンドをコンテナ内で実行できます。ソースをマウントしているため、フォーマットや自動修正、OpenAPI 生成、`bun add` の結果もホストのファイルへそのまま反映されます。

```sh
# 起動中のコンテナでまとめて検証（Lint・整形チェック・型チェック・単体/APIテスト）
docker compose -f compose.dev.yaml exec api bun run check

# 開発サーバー未起動でも単発実行できる
docker compose -f compose.dev.yaml run --rm api bun run check
docker compose -f compose.dev.yaml run --rm api bun run lint:fix
docker compose -f compose.dev.yaml run --rm api bun run build
docker compose -f compose.dev.yaml run --rm api bun add <package>

# ビルド + Playwright E2E テスト（初回のみテスト用イメージをビルド）
docker compose -f compose.dev.yaml run --rm e2e
```

#### VS Code Dev Container を使う場合

`.devcontainer/devcontainer.json` を用意しています。VS Code などの対応エディタでリポジトリを開き **「Reopen in Container」** を選ぶと、ホストに Bun や `node_modules` を置かずに TypeScript 補完・Oxlint・ESLint・Prettier を含めた開発環境がそのまま立ち上がります。

#### Sublime Text から Docker の LSP を使う場合（macOS / Windows 共通）

必要なものは Docker Desktop（または OrbStack 等）と Sublime Text の `LSP` パッケージだけです。ホストへの Node.js・Bun・`node_modules` のインストールは不要です。

1. `workout-log-docker.sublime-project.example` を `workout-log-docker.sublime-project` としてコピーする。
2. `docker compose -f compose.dev.yaml up -d` で開発コンテナを起動する（Sublime Text のビルドシステム `docker: up` からも実行可）。
3. Sublime Text の **Project → Open Project...** で `workout-log-docker.sublime-project` を開く。

`tools/docker-lsp-bridge.ts` がコンテナ内でホスト側パス（macOS の `/Users/...` や Windows の `C:\...`）とコンテナ側 `/app` の URI を自動変換するため、`compose.dev.yaml` 単体のまま OS を問わず動作します。TypeScript 7（`tsc --lsp`）と Oxlint（`oxlint --lsp`）が LSP で動作し、ESLint・Prettier・`check` はビルドシステム `Workout Log (Docker)` からコンテナ内で実行できます。

### ホストのBunで直接開発する場合

コンテナを使わずホストの Bun（1.4 以上）で直接動かす場合は、初回に `bun install --frozen-lockfile` を実行し、別々のターミナルで次を起動します。

```powershell
bun run dev
```

```powershell
bun run dev:web
```

Viteが表示するURLを開きます。`/api` はポート3000へ転送します。Viteの開発サーバーはローカル開発用です。`data/`、`backups/`、SQLiteファイルなどは静的配信の対象から外しています。

環境変数は `PORT`（既定3000）、`HOST`（既定127.0.0.1）、`DATABASE_PATH`（既定 `data/workout.db`）に対応します。別のホスト名でアクセスする場合は `WORKOUT_ALLOWED_ORIGINS` も設定します。環境変数は `.env` またはシェルの環境変数で設定できます。PowerShellでは `$env:PORT='3001'` のように設定します。

### AI エージェント用スキルを再現する

このリポジトリでは、`.agents/skills/` 配下のスキル本体は `.gitignore` で追跡対象外とし、ロックファイル `skills-lock.json` のみをバージョン管理しています。別の環境で同じスキル一式を復元するには、リポジトリルートで次を実行します。

```sh
bun run skills:install
```

Bun を使わない環境では `npx skills install --frozen-lockfile` でも同じコミットのスキルを `.agents/skills/` へ復元できます。スキルを追加・更新した場合は、更新された `skills-lock.json` をコミットしてください。

### AI エージェントによる自律開発（`/goal`・フック・スキル）

このリポジトリでは、長いプロンプトテンプレートを書かずに自律開発を安全に回すため、カスタムスキル `verified-goal` と Antigravity のライフサイクルフックを同梱しています。

#### 普段の使い方（1 行 × 2 パターン）

1. **やりたいことが明確なとき**
   ```text
   /goal 履歴画面の検索で大文字・小文字を区別しないようにして
   ```
   `verified-goal` スキルがタスク種別（`feature` / `bug-fix` / `refactor` / `ui-polish`）を自動分類し、検証通過後の `jj describe` → `jj git push`（`origin` `main`）まで実行します。
2. **仕様がまだ曖昧なとき**
   ```text
   /grill-me テンプレートに部位フィルタを足したい
   ```
   選択式の質問に答えて仕様を固めたら、最後に `/goal これで進めて` と伝えます。

#### 構成と一時無効化

- **配線ファイル（VCS 追跡対象）**：`.agents/skills.json` と `.agents/hooks.json` のみ `.gitignore` の例外として追跡しています（`.agents/skills/*` は引き続き `skills-lock.json` 管理）。
- **スキル本体**：`tools/agents/skills/verified-goal/`（`SKILL.md`・`references/principles.md`・`references/verification-matrix.md`・`references/playbooks/`）
- **フック本体**：
  - `PreToolUse`（`tools/agents/hooks/pre-tool-guard.ts`）：`git commit/push`・通常 DB / `backups/` の削除・`docker compose down -v`・`gh release --notes` 直接渡し・**未コミット／バージョン不一致／未 push／GitHub Actions CI 未通過コミットへの `gh release create`** を `deny`、本番デプロイ（`deploy-prod.sh` / `compose.prod.yaml`）・`tailscale serve/funnel`・CI 通過済み `gh release` 操作・`jj tag set/delete`・破壊的 `jj` 操作を `force_ask` で自動防御します。
  - `Stop`（`tools/agents/hooks/stop-verify-gate.ts`）：コード変更がある場合に `bun run check`、UI 変更時の `test-results/.last-run.json` 鮮度・合否、API 変更時の `docs/openapi.json` 鮮度を自動検証します（変更なし・ドキュメント／画像のみ・異常終了・バックグラウンド稼働中は即スルー、同一差分の連続差し戻しは最大 2 回まで）。
- **一時無効化**：緊急時のみ `.agents/hooks.json` の対象フックに `"enabled": false` を設定し、作業後に元へ戻します。

#### 初回プロジェクト設定（Antigravity）

- **Project-Level Settings > Tool Execution Policy**：`proceed-in-sandbox` または Command Allowlist に安全な開発コマンド（`bun run check`, `bun run build`, `bun run test`, `bun run test:ui`, `bun test *`, `bun run lint*`, `bun run format*`, `bun run typecheck`, `jj --no-pager status`, `jj --no-pager diff*`, `jj --no-pager log*`, `jj describe *`, `jj new*`, `jj bookmark set main*`, `jj git push*`）を登録します。危険コマンドは `PreToolUse` フックが機械的にブロック／確認要求します。
- **App Settings（長時間・夜間稼働時）**：`Keep computer awake` と `Notifications` を有効にします。

#### 別環境（Windows を含む）でのセットアップと動作確認

1. リポジトリ取得後、`bun run skills:install` で外部スキル（`.agents/skills/*`）を復元します（`.agents/skills.json` と `.agents/hooks.json` はリポジトリに含まれているためそのまま有効化されます）。
2. Antigravity のライフサイクルフックはホスト上で実行されるため、**Windows ホストに Bun（`winget install Oven-sh.Bun`）をインストールして PATH を通します**。Docker Compose 開発でホストに `node_modules` を置かない構成でも、`Stop` フックは起動中の `compose.dev.yaml` の `api` コンテナへ自動フォールバックします。
3. Windows 実機（PowerShell）でのフック動作確認例：
   ```powershell
   Push-Location .agents
   '{"hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"Remove-Item -Path .\\data\\workout.db -Force"}}}' | bun ../tools/agents/hooks/pre-tool-guard.ts
   '{"hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"del .\\data\\browser-test.db"}}}' | bun ../tools/agents/hooks/pre-tool-guard.ts
   '{"hookEventName":"Stop","terminationReason":"USER_CANCELED","fullyIdle":true}' | bun ../tools/agents/hooks/stop-verify-gate.ts
   Pop-Location
   ```
   1 行目は `{"decision":"deny",...}`、2 行目は `{}`、3 行目は `{"decision":"allow"}` が返れば正常です（UTF-8 BOM 付き入力にも対応しています）。

#### フィードバックループと並列化

- レビューでエージェントのミスを見つけたら、`AGENTS.md` へ長文を足す前に「決定的レイヤー」へ昇格させます（静的な誤り → Lint・型・依存ルール、危険コマンド → `pre-tool-guard.ts`、境界取りこぼし → 回帰テスト、手順抜け → `verified-goal` の `references/`）。
- まず単一の `/goal` で手戻りが少なく安定して回ることを確認してから、独立した複数タスクを `/teamwork` 等で並列化します。

#### 出典・ライセンス帰属

`verified-goal` スキルの構成・原則体系は、Lauren Tan（`@poteto`）氏による `pstack`（`https://github.com/cursor/plugins/tree/main/pstack`, MIT License）および講演 _"All Code Is Slop (Except Mine)"_（AI Engineer CODE 2026）の設計思想を参考に、本リポジトリ向けに独自構築したものです。著作権表示および MIT ライセンス許諾表示は [`tools/agents/skills/verified-goal/ATTRIBUTION.md`](../tools/agents/skills/verified-goal/ATTRIBUTION.md) を参照してください。

## APIと検証

Docker を使う場合は各コマンドの前に `docker compose -f compose.dev.yaml exec api`（または `run --rm api`）を付けて実行します。E2E テストは `docker compose -f compose.dev.yaml run --rm e2e` を使用します。

```powershell
bun run lint
bun run test
bun run typecheck
bun run build
bun run test:ui
bun run format:check
bun run check:release
```

React / Vite、Konsta UI / Tailwind CSSで画面を作り、Fastify 5 / TypeBoxでAPI、SQLiteで永続化を担います。TypeScript 7を使い、HTTP/JSONのAPIを `/api/v1/` で提供します。

`bun run check` はLint・整形・型チェック・単体/APIテストをまとめて実行します。Oxlintはコードの誤りとReact Hooks、ESLint＋Stylisticは可読性、Prettierは整形を担当します。`bun run lint:fix` はこの順で自動修正するため、実行後に差分を確認してください。

`bun run check:release` は、`bun run check`・`bun audit --prod`・`bun run build`・`docs/openapi.json` 差分検査・バージョン表記一致検査（`package.json` / `README.md` / `android/app/build.gradle` / `docs/openapi.json`）・README 用画像の存在と鮮度チェック・`bun run test:ui` を一括実行します。GitHub Actions（`.github/workflows/ci.yml`）でも `main` への push・`main` 向け PR・リリースタグ（`v*`）の push・手動実行時に同じ検証が実行されます。リリース公開は必ず `main` push 後の CI 通過を確認してから実行します。

UI や主要導線を変更したリリース前には、`bun run build` のあとに次を実行して `docs/images/hero-light.png`・`docs/images/hero-dark.png`・`docs/images/demo-workflow.gif` を再生成できます（一時テスト用 SQLite を使うため、通常利用の `data/workout.db` には影響しません）。

```sh
bun run readme:images
```

### GitHub Release ノートの作成・更新（文字化け防止）

Windows PowerShell のダブルクォート文字列ではバッククォート（`` ` ``）がエスケープ文字として解釈されるため、`gh release create` / `edit` の `--notes "..."` へ Markdown を直接渡すと `` `bun` `` がバックスペース制御文字へ化けるなどの事故が起きます。リリースノートは必ず UTF-8 ファイル経由（`--notes-file`）で渡し、反映後に本文を読み戻して確認します。

```powershell
# PowerShell: 変数・バッククォート展開されないヒア文字列（@' ... '@）で UTF-8 ファイルを作成
@'
### 主な変更点
- ...
'@ | Set-Content -Path release-notes.md -Encoding utf8NoBOM

gh release create vX.Y.Z --title "vX.Y.Z" --notes-file release-notes.md
gh release view vX.Y.Z --json body
Remove-Item release-notes.md
```

```sh
# macOS / Linux (zsh / bash): シングルクォート終端のヒアドキュメントで標準入力から渡す
gh release create vX.Y.Z --title "vX.Y.Z" --notes-file - <<'EOF'
### 主な変更点
- ...
EOF
gh release view vX.Y.Z --json body
```

### テスト設計チェックリスト（再発防止の基準）

純粋関数の単体テストが充実していても、過去のリリース（v1.5.0〜v1.8.0）では**外部境界や実ブラウザ結合部のテスト漏れ**から不具合や手戻りが発生しました。機能追加・リファクタリング時は、同じミスを繰り返さないよう以下を実装と同一コミットで検証します。

1. **プラットフォーム境界の4条件（教訓: v1.5.1 Android通知遅延、v1.6.1 PC PWA 共有失敗）**
   - Web Share / Notification / Clipboard / Capacitor 等の環境依存処理は、「モバイル PWA（`pointer: coarse`）」「PC PWA（`pointer: fine`）」「実行時拒否（`NotAllowedError` 等）」「Android ネイティブ（`isNativeApp() === true`）」の分岐とペイロード仕様を必ずテストする。
2. **UI クリップ・最小件数・全ルート網羅（教訓: v1.8.0 種目管理メニュー見切れ）**
   - ポップオーバーや操作メニュー（`ItemMenu`）は、親要素の `overflow-hidden`（Konsta UI `<Block inset>`）や `content-visibility: auto` で切り取られないポータル構造を維持し、E2E では「0件・1件（最小カード高さ）・320px / 390px 幅」で `assertButtonUnclippedAndTappable`（画面内収まり＋`elementFromPoint` ヒット）を確認する。
   - 新規画面・サブページ（`/exercises`・`/templates` 等）を追加したら、`ROUTE_PATHS` 巡回テストと主要 CRUD の E2E を同時に追加する。
3. **通常モーション（`reducedMotion: 'no-preference'`）の確認（教訓: スワイプ削除の赤色滲み）**
   - Playwright の既定設定は `reducedMotion: 'reduce'` だが、スワイプ・ボトムシート・アニメーション完了タイマーに関わる変更では、`reducedMotion: 'no-preference'` の E2E スモークで遷移後の DOM 状態（`visibility: hidden` 等）を実ブラウザ検証する。
4. **ストレージ・通信の異常注入（教訓: IndexedDB 破損時の空上書き・SW エラー握りつぶし）**
   - 正常系モックだけでなく、`QuotaExceededError`・IndexedDB トランザクション中断・破損 JSON・HTTP 200 の壊れた JSON を注入し、「既存データを空で上書きしない」「保存完了前にメモリキャッシュを先行確定しない」「想定外エラーを握りつぶさず記録する」ことをテストする。
5. **SQLite とローカルエンジンの契約パリティ（教訓: オフラインモードとの仕様乖離）**
   - `backend/db/` または `frontend/src/lib/inMemoryApiEngine.ts` / `localQueries.ts` を変更した際は、`tests/query-adapter-parity.test.ts` で両アダプタの出力一致を確認し、ローカル保存モードのブラウザ E2E を維持する。
6. **UI・CSS・ルーティング変更時の E2E 必須化とリリース前ゲート**
   - UI や状態接続部に触れた変更では `bun run check` のみで完了とせず、必ず `bun run test:ui`（リリース前・push 前は `bun run check:release`）を通過させる。
7. **クリーン環境・CI 先行確認（教訓: v1.9.0 未ビルド時 404 欠落と SW による E2E ルートバイパス）**
   - サーバーの 404 ハンドラなど API 契約は `dist/` 未生成環境（CI 初回テスト・開発 API 単体起動）でも成立することを回帰テストで固定し、Playwright E2E は `playwright.config.ts` で `serviceWorkers: 'block'` を共通適用して SW の `clients.claim()` による `page.route()` バイパスを防ぐ。
   - タグ作成・GitHub Release 公開は必ず `main` push 後の GitHub Actions CI（`ci.yml`）成功を確認してから実行する（`pre-tool-guard.ts` が未通過コミットへの `gh release create` を `deny` で阻止）。

機能と受入条件は[要件定義書](requirements.md)、画面と外部仕様は[基本設計書](basic-design.md)、内部処理とデータ形式は[詳細設計書](detailed-design.md)を参照してください。モジュールの責務は[ソース構成](architecture.md)、変更時の約束は[開発ガイド](../AGENTS.md)に記載しています。アプリのバージョンは `package.json` を正本とし、APIの `/api/v1/` とバックアップの `schema_version` は別に管理します。

`test:ui` は Docker の `e2e` サービスでは同梱の Chromium、ホスト実行時は既定でインストール済み Google Chrome を使います（環境変数 `PLAYWRIGHT_CHANNEL` で切り替え可能）。ワーカーごとに独立したポート（既定 3100 起点、環境変数 `PLAYWRIGHT_PORT` / `PLAYWRIGHT_WORKERS` で変更可能）とテスト用DB（Docker 内は `/app/data/browser-test.db`、ホスト実行時は `data/browser-test.db` およびワーカー別一時ファイル）を使用して並列実行し、通常のDBは対象外です。記録画面の参考スクリーンショット（`docs/mobile-*.png` 等）を再生成する場合は `CAPTURE_SCREENSHOTS=1` を付けて実行します。

`bun run build` は型チェック、Webビルド、静的アセットの事前圧縮、`docs/openapi.json` の生成を行います。Fastifyはブラウザの `Accept-Encoding` に応じて Brotli、gzip、または元のファイルを配信します。稼働中の仕様は `/api/v1/openapi.json`、ヘルスチェックは `/api/v1/health` です。個別リソースAPIに加え、スコープ取得API（`/api/v1/bootstrap`・`/home`・`/record-day`・`/history`・`/analytics/summary`・`/analytics/overview`・`/analytics/exercise-detail`）と行単位楽観ロック更新API（`/api/v1/mutations`）を提供しています。

テストでは、計算・整数保存・DBの永続化と制約・更新競合・JSON復元・OpenAPIを扱います。UIテストでは、スマートフォン幅での記録操作、再読込、保存失敗からの再試行などを検証します。PC上のブラウザによる検証と実機での検証は区別しています。

## SQLiteをバックアップする

SQLiteファイル自体を安全に退避する場合：

```powershell
bun run backup
```

SQLite Online Backup APIを使い、既定では `backups/` に生成します。実行時は対象サーバーと同じ `DATABASE_PATH` を指定してください。保存先は `BACKUP_DIR` で変更できます。元のファイルが存在しない場合や、初期化済みのWorkout Logデータベースと確認できない場合は、エラーで終了します。稼働中の `.db` 単体を手動コピーしないでください。

Dockerでは `docker compose exec workout-log bun run backup` で `/app/data/backups/` に生成します。コンテナと元のDBを同時に失った場合に備え、出力されたファイルを `docker compose cp` などで取り出し、別のストレージにも保管してください。

復元を試すときは、生成したバックアップを検証用の別ファイルへコピーし、コピーを `DATABASE_PATH` に指定します。別の `PORT` で起動し、記録、メモ、更新番号を確認します。実際にDBを切り替える場合は、現行DBのバックアップを取得し、サービスを停止してから、新しいパスに復元したファイルを指定します。切り替え先で保存と再読み込みを確認し、問題があれば元のパスに戻します。

## 推奨構成と本番配置

スマートフォンや複数の PC から安全に利用するため、**外部から閉ざされたサーバー（自宅PC・VPS・クラウド等）＋ Docker Compose ＋ Tailscale Serve** の構成を推奨します。

```mermaid
flowchart LR
  subgraph Devices["利用端末（Tailnet 参加済み）"]
    Phone["スマートフォン<br/>PWA / Web Push"]
    PC["PC ブラウザー"]
  end

  TS["Tailscale Serve<br/>HTTPS（例: 8443）<br/>ACL で端末制限"]

  subgraph Host["サーバーホスト"]
    App["Docker コンテナ<br/>Workout Log<br/>127.0.0.1:3000"]
    DB[("SQLite<br/>workout-data ボリューム")]
  end

  Phone & PC -- "HTTPS" --> TS
  TS -- "http://127.0.0.1:3000" --> App
  App <--> DB
```

| 役割            | 構成・ポイント                                                                        |
| --------------- | ------------------------------------------------------------------------------------- |
| 利用端末        | Tailnet に参加したスマートフォン・PC。スマートフォンは PWA としてホーム画面に追加可能 |
| Tailscale Serve | プライベートネットワーク上で HTTPS を終端し、ACL でアクセス可能な端末を限定する       |
| Workout Log     | 非 root の `bun` ユーザーで動作し、ホストの `127.0.0.1:3000` にのみ公開する           |
| SQLite          | 名前付きボリューム `workout-data` に永続化し、コンテナ再作成後も記録を保持する        |

### 1. 許可オリジンを設定してコンテナを起動する

外部からアクセスするオリジン（リバースプロキシ・Tailscale Serve・LAN 等のスキーム・ホスト名・ポート）を `WORKOUT_ALLOWED_ORIGINS` に指定し、Docker Compose で起動します（複数はカンマ区切り、ループバックは既定で許可）。

リリースごとにディレクトリが切り替わる本番運用（例：`/opt/workout-log/releases/<hash>`）では、リリースディレクトリ外の共有 `.env`（例：`/opt/workout-log/.env`、ひな形は `.env.example`）を配置し、`compose.prod.yaml` と `--env-file` を併用して起動します。

```sh
# 本番（外部公開）構成: WORKOUT_ALLOWED_ORIGINS が空だと Compose・アプリ起動の両方で即エラー終了
docker compose -f compose.yaml -f compose.prod.yaml --env-file /opt/workout-log/.env up --build -d --wait

# 事前チェック・起動・Host ヘッダー付き疎通確認をまとめて実行する場合
ENV_FILE=/opt/workout-log/.env sh tools/deploy-prod.sh
```

- `compose.prod.yaml` は `WORKOUT_ALLOWED_ORIGINS` の必須化と `WORKOUT_REQUIRE_ALLOWED_ORIGINS=true` を有効化し、設定漏れによるサイレント起動（全リクエスト 403）を防ぎます。
- `tools/deploy-prod.sh` は既定の Compose プロジェクト名を `workout-log`（`-p workout-log`）に固定してリリースディレクトリ切替時の別ボリューム作成事故を防ぎ、起動後に永続ボリューム接続・非 root 稼働・稼働 API バージョン・`Host` ヘッダー疎通・不正 `Host` / Funnel 拒否を一括検証します。
- コンテナの `healthcheck`（`backend/healthcheck.ts`）は、`WORKOUT_ALLOWED_ORIGINS` が設定されている場合、その各オリジンの `Host` ヘッダーで `/api/v1/health` が `200` を返すことを検証します（未設定のローカル単体起動時のみ `127.0.0.1` で検証）。
- 公開 URL 自体への疎通も確認したい場合は `VERIFY_PUBLIC_ORIGIN=1 ENV_FILE=/opt/workout-log/.env sh tools/deploy-prod.sh` を使用します。
- 最終イメージには `bun install --frozen-lockfile --production` で実行用依存のみを同梱します。
- ホストのディレクトリ（例：`/opt/workout-log/data/`）を直接マウントする場合は、事前に所有権と権限を確認して `compose.yaml` を調整してください。
- `docker compose down -v` はデータボリュームを削除するため実行しないでください。

### 2. Tailscale Serve で HTTPS 公開する

サーバーホスト上で `127.0.0.1:3000` を Tailnet 内の HTTPS ポートへ公開します。

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:3000
```

- アプリはアクセスできるクライアントに記録の読み書きを許可します。Tailnet のアクセスルール（ACL）で自分の利用端末に限定してください。
- 不特定多数へ公開する Tailscale Funnel は使用しないでください（`tailscale-funnel-request` ヘッダー付きのリクエストはサーバー側で 403 拒否します）。
- 運用開始前に、許可した端末からの接続と、許可外の端末からの拒否を確認してください。

### 3. スマートフォンから開く

1. スマートフォン側で Tailscale に接続し、設定した HTTPS URL（例：`https://workout.example-tailnet.ts.net:8443/`）をブラウザーで開きます。
2. 必要に応じてブラウザーのメニューから「ホーム画面に追加」すると、PWA として全画面で起動できます（PWA インストールと Web Push 通知には HTTPS または `localhost` が必要です）。

本番環境への反映や設定変更は、事前の確認と承認を行ってから実施してください。

## Android アプリをビルドする

既存のフロントエンドを Capacitor でパッケージ化した Android アプリ版をビルドできます。ホスト環境に Bun（1.4 以上）、JDK（21 以上、または Android Studio 同梱 JBR）、および Android SDK が必要です。

```sh
# 型チェック・Android向けWebビルド・Capacitor同期
bun run build:android

# 上記に加えて Debug APK を生成（android/app/build/outputs/apk/debug/app-debug.apk）
bun run android:apk

# 署名済み Release APK を生成（android/app/build/outputs/apk/release/app-release.apk）
bun run android:release

# Android Studio で android/ プロジェクトを開く
bun run android:open
```

- `tools/build-android.ts` は `VITE_ANDROID_APP=true`・`VITE_BASE_PATH=./` でフロントエンドをビルドし、`cap sync android` を実行します。`--apk` で `assembleDebug`、`--release` で `assembleRelease`（R8 最適化・リソース縮小・署名）を実行します。JDK は `JAVA_HOME` や Android Studio 同梱 JBR 等の候補から **JDK 21 以上** を自動選択するため、ホストの既定 `JAVA_HOME` が古い版を指していても切り替わります。
- Release 署名には `android/keystore.properties`（Git 管理外）または環境変数 `ANDROID_KEYSTORE_PATH` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` を使用します。秘密鍵（`.jks`）とパスワードはリポジトリへ含めず、手元の安全な場所へバックアップしてください。
- サーバー接続モードでは `CapacitorHttp` 経由でリクエストするため、既存サーバー側の `WORKOUT_ALLOWED_ORIGINS` 設定やセキュリティ制約を緩める必要はありません。
- Web 本番ビルド（`bun run build`）や GitHub Pages デモ版ビルド（`bun run build:pages`）へ影響を与えないため、Android ビルド後にローカルサーバーをそのまま起動する場合は `bun run build` で Web 向け `dist/` を再生成してください。

## 依存関係とファイル形式

- DockerのBunは1.4.5を指定しています。ホストで起動する場合も、利用する版のセキュリティ更新を適用してください。
- 依存関係は `bun audit` で確認します。利用中の主要パッケージについては、メンテナーのセキュリティ告知も確認してください。
- `bun audit --prod` は最終イメージに入る実行用依存関係のみを監査します。開発用依存を含めた全体の監査は `bun audit` で確認し、修正版が公開された依存関係は順次更新します。

テキストはUTF-8・LFに統一し、PrettierとEditorConfigを設定しています。
