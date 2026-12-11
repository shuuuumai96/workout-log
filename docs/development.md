# 開発・運用ガイド

[READMEに戻る](../README.md)

コードを変更する人と、自分のサーバーで運用する人向けの手順です。手元のPCで試すだけなら、READMEの起動手順を使ってください。以下のコマンドはリポジトリのルートで実行します。

## 開発用サーバーを起動する

### Docker Composeで起動

macOS・Windowsでは Docker Desktop、Linuxでは Docker Engine と Compose プラグインを使えます。Compose Watch に対応する Docker Compose 2.22 以上が必要です。ホストへの Bun のインストールは不要です。

```sh
docker compose -f compose.dev.yaml up --build --watch
```

[http://127.0.0.1:5173/](http://127.0.0.1:5173/) を開きます。ホストでコードを編集するとコンテナに同期され、Vite が画面を更新し、Fastify が関連するコードの変更時に再起動します。依存関係の定義を変更するとイメージが再ビルドされます。

停止は `Ctrl+C` です。開発用 SQLite は名前付きボリューム `workout-log-dev_dev-data` に保存され、次の起動でも使えます。ローカル起動や本番用 Compose のデータとは分かれています。

ターミナルを閉じても起動したままにするには、代わりにバックグラウンドで起動します。コードの自動反映も使う場合は、別のターミナルで `watch` を実行します。

```sh
docker compose -f compose.dev.yaml up --build -d
docker compose -f compose.dev.yaml watch
```

`ERR_CONNECTION_REFUSED` が出る場合は、`docker compose -f compose.dev.yaml ps -a` で `api` と `web` の状態を確認してください。コンテナが停止していれば起動し、ポート番号を含めた `http://127.0.0.1:5173/` を開き直します。起動後も接続できない場合は、`docker compose -f compose.dev.yaml logs api web` でエラーを確認できます。

バックグラウンドで起動したコンテナを停止するには、`docker compose -f compose.dev.yaml down` を実行します。

型チェックや単体・API テストも起動中のコンテナで実行できます。

```sh
docker compose -f compose.dev.yaml exec api bun run typecheck
docker compose -f compose.dev.yaml exec api bun run test
```

### ホストのBunで起動

初回は `bun install --frozen-lockfile` で依存パッケージをインストールします。

開発時は別々のターミナルで次を実行します。

```powershell
bun run dev
```

```powershell
bun run dev:web
```

Viteが表示するURLを開きます。`/api` はポート3000へ転送します。Viteの開発サーバーはローカル開発用です。`data/`、`backups/`、SQLiteファイルなどは静的配信の対象から外しています。

環境変数は `PORT`（既定3000）、`HOST`（既定127.0.0.1）、`DATABASE_PATH`（既定 `data/workout.db`）に対応します。別のホスト名でアクセスする場合は `WORKOUT_ALLOWED_ORIGINS` も設定します。環境変数は `.env` またはシェルの環境変数で設定できます。PowerShellでは `$env:PORT='3001'` のように設定します。

## APIと検証

```powershell
bun run lint
bun run test
bun run typecheck
bun run build
bun run test:ui
bun run format:check
```

React / Vite、Konsta UI / Tailwind CSSで画面を作り、Fastify 5 / TypeBoxでAPI、SQLiteで永続化を担います。TypeScript 7を使い、HTTP/JSONのAPIを `/api/v1/` で提供します。

`bun run check` はLint・整形・型チェック・単体/APIテストをまとめて実行します。Oxlintはコードの誤りとReact Hooks、ESLint＋Stylisticは可読性、Prettierは整形を担当します。`bun run lint:fix` はこの順で自動修正するため、実行後に差分を確認してください。

機能と受入条件は[要件定義書](requirements.md)、画面と外部仕様は[基本設計書](basic-design.md)、内部処理とデータ形式は[詳細設計書](detailed-design.md)を参照してください。モジュールの責務は[ソース構成](architecture.md)、変更時の約束は[開発ガイド](../AGENTS.md)に記載しています。アプリのバージョンは `package.json` を正本とし、APIの `/api/v1/` とバックアップの `schema_version` は別に管理します。

`test:ui` はインストール済みMicrosoft Edgeを使います。テスト用ポート3100と `data/browser-test.db` を使用し、テスト用DBの内容を初期化します。通常のDBは対象外です。

`bun run build` は型チェック、Webビルド、静的アセットの事前圧縮、`docs/openapi.json` の生成を行います。Fastifyはブラウザの `Accept-Encoding` に応じて Brotli、gzip、または元のファイルを配信します。稼働中の仕様は `/api/v1/openapi.json`、ヘルスチェックは `/api/v1/health` です。個別リソースAPIに加え、スコープ取得API（`/api/v1/bootstrap`・`/home`・`/record-day`・`/history`・`/analytics/summary`）と行単位楽観ロック更新API（`/api/v1/mutations`）を提供しています。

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

Tailnet からアクセスするオリジン（スキーム・ホスト名・ポート）を `WORKOUT_ALLOWED_ORIGINS` に指定し、Docker Compose で起動します。`.env` またはシェルの環境変数で渡せます（複数はカンマ区切り、ループバックは既定で許可）。

```sh
WORKOUT_ALLOWED_ORIGINS=https://workout.example-tailnet.ts.net:8443 docker compose up --build -d
```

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

## 依存関係とファイル形式

- DockerのBunは1.4.5を指定しています。ホストで起動する場合も、利用する版のセキュリティ更新を適用してください。
- 依存関係は `bun audit` で確認します。利用中の主要パッケージについては、メンテナーのセキュリティ告知も確認してください。
- `bun audit --prod` は最終イメージに入る依存関係を監査します。ルートの全体監査では、ViteやStylisticが参照する `picomatch` の警告が残る場合があります。公式修正版が公開されたら開発用依存を更新します。[CVE-2026-112366](https://github.com/advisories/GHSA-fc5q-39xc-vjpf)

テキストはUTF-8・LFに統一し、PrettierとEditorConfigを設定しています。
