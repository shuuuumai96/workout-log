<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/logo-light.svg" />
    <img src="docs/images/logo-light.svg" width="360" alt="workout-log" />
  </picture>
</p>

<p align="center">前回の記録を、次のセットへ。</p>

<p align="center">
  <a href="https://github.com/shuuuumai96/workout-log/actions/workflows/deploy-pages.yml"><img src="https://github.com/shuuuumai96/workout-log/actions/workflows/deploy-pages.yml/badge.svg" alt="Deploy GitHub Pages Demo" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
  <a href="https://shuuuumai96.github.io/workout-log/"><img src="https://img.shields.io/badge/Demo-GitHub%20Pages-2ea44f?logo=githubpages&logoColor=white" alt="Demo on GitHub Pages" /></a>
  <a href="https://shuuuumai96.github.io/workout-log/architecture/"><img src="https://img.shields.io/badge/Architecture-Dependency%20Graph-7c3aed" alt="Architecture Dependency Graph" /></a>
  <a href="https://open.vscode.dev/shuuuumai96/workout-log"><img src="https://img.shields.io/static/v1?logo=visualstudiocode&amp;label=&amp;message=Open%20in%20Visual%20Studio%20Code&amp;labelColor=2c2c32&amp;color=007acc&amp;logoColor=007acc" alt="Open in Visual Studio Code" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Bun-%3E%3D1.4-000000?logo=bun&logoColor=white" alt="Bun >=1.4" />
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 7" />
  <img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white" alt="Fastify 5" />
  <img src="https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite" />
</p>

筋トレの重量と回数、有酸素運動の時間と距離を残す、個人用のトレーニング記録アプリです。前回の値を見ながら入力し、日別の履歴と推移グラフで振り返れます。自分のPCやサーバーで動かして使います。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png" />
    <img src="docs/images/hero-light.png" width="840" alt="Workout Log のホーム・記録・分析画面（ライト／ダークテーマ対応）" />
  </picture>
</p>

<p align="center">
  <sub>ホームで今日の積み上げを把握し、前回を見ながら記録して、推移グラフで伸びを振り返る</sub>
</p>

**[デモ版を試す（GitHub Pages）](https://shuuuumai96.github.io/workout-log/)** — インストール不要。サンプルデータ入りで、入力内容はブラウザ内にのみ保存されます。

**[Android アプリ（APK）をダウンロード](https://github.com/shuuuumai96/workout-log/releases/latest)** — 最新の GitHub Releases から `workout-log-v*.apk` を端末へダウンロードしてインストールできます（サーバー不要でオフライン完結／既存サーバーへの接続切替に対応）。

**[ソース依存関係グラフを見る](https://shuuuumai96.github.io/workout-log/architecture/)** — フロントエンド・バックエンド・共有層のモジュール構成と依存制約をブラウザで探索できます。

## 記録から振り返りまで

<p align="center">
  <img src="docs/images/demo-workflow.gif" width="280" alt="記録画面で前回の62.5kg×10回を見ながら65kg×10回を入力し、自動保存・休憩タイマー開始・履歴と分析グラフへ移動する操作デモ" />
</p>

<p align="center">
  <sub>前回 62.5kg を見ながら 65kg × 10回を入力 → 自動保存 → 休憩タイマー開始 → 履歴・分析で推移を確認</sub>
</p>

セットを終えたら重量と回数を残し、休憩の間に前回の記録を見て次のセットを決める——その短い往復を少ない操作で済ませたくて、前回の値を入力欄の隣に置きました。同じ内容ならそのままコピーして、変わったところだけ直せます。必要な値が揃えば、実施済みとして自動で保存されます。

続けてきた記録を、自分の手元に持ち続けられることも大切にしています。数か月前の重量も、その日に残したメモも、次のトレーニングの手がかりになるからです。データは自分のサーバーで管理でき、分析用の書き出しやバックアップ・復元もJSON形式で行えます。

## まずはPCで使ってみる

**必要なもの：Docker（Bun や Node.js のインストールは不要）。** このリポジトリをダウンロード・展開し、`compose.yaml` があるフォルダーでターミナルを開きます。

```sh
docker compose up --build -d
```

[http://127.0.0.1:3000/](http://127.0.0.1:3000/) を開き、**「今日の種目を記録」→ 種目を選択 → 重量・回数を入力**。画面上部が「保存済み」になれば、最初の記録は完了です。

停止は `docker compose down`、次回は `docker compose up -d` で起動できます。記録は Docker ボリューム `workout-data` に残ります（`down -v` は記録も消えるため使わないでください）。

コードを編集・検証する場合も Docker だけで完結します。[開発・運用ガイド（Docker Compose での開発）](docs/development.md#docker-composeで開発する)を参照してください。スマートフォンのブラウザーから使うには、[推奨構成と本番配置](docs/development.md#推奨構成と本番配置)を参照してください。

<details>
<summary>Docker を使わず、ホストの Bun（1.4 以上）で直接起動する場合</summary>

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

終了は `Ctrl+C`、次回は `bun run start` だけで起動できます。記録は `data/workout.db` に残ります。

</details>

## 推奨構成

自宅のPCやVPS・クラウドなど、外部から閉ざされたサーバー上でアプリを動かし、スマートフォンやPCからは **Tailscale（Tailnet）経由の HTTPS** で接続する構成を推奨しています。

```mermaid
flowchart LR
  subgraph Devices["利用端末"]
    Phone["スマートフォン<br/>PWA / ホーム画面追加"]
    PC["PC ブラウザー"]
  end

  TS["Tailscale Serve<br/>HTTPS 終端・端末制限"]

  subgraph Host["サーバー（自宅PC / VPS / クラウド）"]
    App["Workout Log<br/>127.0.0.1:3000"]
    DB[("SQLite<br/>workout.db")]
  end

  Phone & PC -- "HTTPS（Tailnet内のみ）" --> TS
  TS -- "http://127.0.0.1:3000" --> App
  App <--> DB
```

- **外部へ直接公開しない**: アプリはホストの `127.0.0.1:3000` でのみ待ち受け、インターネットには公開しません（Tailscale Funnel からのアクセスもサーバー側で拒否します）。
- **HTTPS と端末制限を Tailscale に任せる**: Tailscale Serve で HTTPS を終端することで、PWA のホーム画面追加や休憩タイマーの Web Push 通知が利用でき、Tailnet のアクセス制御で自分の端末だけに限定できます。
- **複数端末で同じ記録を扱う**: データはサーバーの SQLite に集約されるため、ジムではスマートフォンから記録し、あとから PC で振り返るといった使い方ができます。

具体的な起動・Tailscale Serve 設定手順は [開発・運用ガイド](docs/development.md#推奨構成と本番配置) を参照してください。

## Android アプリ版（オフライン完結／サーバー接続切替）

[GitHub Releases（最新版）](https://github.com/shuuuumai96/workout-log/releases/latest) の Assets から署名済み APK（`workout-log-v*.apk`）をダウンロードし、Android 端末でタップしてインストールできます（初回のみブラウザやファイルアプリからの「不明なアプリのインストール」を許可してください）。

- **オフライン完結モード（初期設定）**: サーバーなしで端末内の IndexedDB に全記録を保存し、記録・履歴・分析・テンプレート・休憩タイマーのローカル通知・Android 共有シートからの JSON 書き出しまで単体で完結します。
- **サーバー接続モード**: **設定 → データ → 保存先** から任意のサーバー URL（Tailscale HTTPS やローカル LAN 等）を入力・疎通確認して既存サーバーへ接続できます。
- **データ引き継ぎ**: 保存先を切り替える際、「今の記録をコピーして移行」を有効にすると、件数確認のうえローカル ⇄ サーバー間で全記録を安全にコピーできます。

自分でビルドする場合は [開発・運用ガイド（Android アプリをビルドする）](docs/development.md#android-アプリをビルドする) を参照してください。

## 保存と利用上の注意

現在のバージョンは **1.5.0** です。認証は未実装のため、アクセスを制限した環境で利用してください。

通信が切れたときは、端末に下書きを残します。通信が戻ったら保存状態を確認してください。設定画面から定期的にJSONでバックアップできます。

- [使い方とデータ管理](docs/usage.md)：セット入力、履歴、保存失敗時の対応、JSONの書き出しと復元
- [開発・運用ガイド](docs/development.md)：開発用の起動、テスト、API、サーバー設定
- [要件定義書](docs/requirements.md)・[基本設計書](docs/basic-design.md)・[詳細設計書](docs/detailed-design.md)

## ライセンス

[GNU AGPLv3](LICENSE)
