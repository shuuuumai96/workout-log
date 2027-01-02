<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/logo-light.svg" />
    <img src="docs/images/logo-light.svg" width="360" alt="workout-log" />
  </picture>
</p>

<p align="center">前回の記録を、次のセットへ。</p>

<p align="center">
  <a href="https://github.com/shuuuumai96/workout-log/releases/latest"><img src="https://img.shields.io/badge/Version-1.9.0-0f766e" alt="Version 1.9.0" /></a>
  <a href="https://github.com/shuuuumai96/workout-log/actions/workflows/deploy-pages.yml"><img src="https://github.com/shuuuumai96/workout-log/actions/workflows/deploy-pages.yml/badge.svg" alt="Deploy GitHub Pages Demo" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
  <a href="https://shuuuumai96.github.io/workout-log/"><img src="https://img.shields.io/badge/Demo-GitHub%20Pages-2ea44f?logo=githubpages&logoColor=white" alt="Demo on GitHub Pages" /></a>
  <a href="https://shuuuumai96.github.io/workout-log/architecture/"><img src="https://img.shields.io/badge/Architecture-Dependency%20Graph-1d4ed8" alt="Architecture Dependency Graph" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Bun-%3E%3D1.4-000000?logo=bun&logoColor=white" alt="Bun >=1.4" />
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 7" />
  <img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white" alt="Fastify 5" />
  <img src="https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite" />
</p>

筋トレの重量・回数と有酸素運動の時間・距離を残す、個人用のトレーニング記録アプリです。前回の値を見ながらその場で入力し、日別の履歴と推移グラフで伸びを振り返れます。ブラウザ（PWA）でも、Android アプリ（APK）でも使えます。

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

**[Android アプリ（APK）をダウンロード](https://github.com/shuuuumai96/workout-log/releases/latest)** — GitHub Releases から最新の `workout-log-v*.apk` を取得できます（サーバー不要でオフライン完結／既存サーバー接続への切替に対応）。

**[ソース依存関係グラフを見る](https://shuuuumai96.github.io/workout-log/architecture/)** — フロントエンド・バックエンド・共有層のモジュール構成と依存制約を確認できます。

## 自分に合った使い始め方を選ぶ

用途に合わせて 4 つの使い方ができます。

| 目的                                        | 選び方                                                                             | データの保存先                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| まず操作感を試す                            | [GitHub Pages デモ版](https://shuuuumai96.github.io/workout-log/)を開く            | ブラウザ内（設定から初期状態にリセット可能）               |
| Android スマホ単体ですぐ使う                | [Android アプリ版（APK）](#android-アプリ版オフライン完結サーバー接続切替)を入れる | 端末内（あとから自分のサーバーへ移行可能）                 |
| スマホ（PWA）と PC で同じ記録を使う（推奨） | [自宅サーバー・Tailscale・PWA](#推奨構成自宅サーバーtailscalepwa)で動かす          | 自分のサーバーの SQLite                                    |
| 手元の PC だけで使う                        | [Docker Compose または Bun](#まずは手元の-pc-で動かす)で起動する                   | ローカルの SQLite（Docker ボリューム / `data/workout.db`） |

## 使い方ガイド（記録から振り返りまで）

<p align="center">
  <img src="docs/images/demo-workflow.gif" width="280" alt="記録画面で前回の62.5kg×10回を見ながら65kg×10回を入力し、自動保存・休憩タイマー開始・履歴と分析グラフへ移動する操作デモ" />
</p>

<p align="center">
  <sub>前回 62.5kg を見ながら 65kg × 10回を入力 → 自動保存 → 休憩タイマー開始 → 履歴・分析で推移を確認</sub>
</p>

画面下部のタブバーは **ホーム / 記録 / 履歴 / 分析 / 設定** の 5 つで構成されています。初めて使うときは次の流れで操作します。

### 1. 種目を選ぶ、またはメニュー表から 1 タップで呼び出す

- **1 種目ずつ選ぶ**: ホームの「今日の種目を記録」（または記録画面右上の `＋`）から種目を選びます。胸・背中・脚など **9 部位・42 種目** が最初から入っているため、初期登録は不要です。自分用のオリジナル種目もその場で追加できます。
- **メニュー表（テンプレート）でまとめて入れる**: 「胸の日」「下半身」などよく行う種目の組み合わせを、ホームのメニュー表や **設定 → テンプレートの管理** に登録しておくと、1 タップでまとめて記録画面へ展開できます。全体のトレーニング方針や曜日スケジュールのメモも同じ場所に残せます。

### 2. 前回の値を見ながらセットを記録する

セット入力はジムで片手でも素早く終えられるように設計しています。

- **前回の値をそのまま転記**: 入力欄の近くに前回記録が表示されます。値をタップすればそのまま転記でき、前回の全セットを一括コピーすることもできます。「セット追加」は直前のセットの値を引き継ぎます。
- **完了チェックは不要・自動で保存**: 通常の重量種目は「重量と回数」、自重種目は「回数」、アシスト種目は「補助重量と回数」、有酸素運動は「時間」が揃った時点で自動的に実施済みになり、編集後すぐ自動保存されます（画面上部に「保存済み」と表示されます）。入力途中の未完了セットもそのまま残せます。
- **ジム向けの補助操作**:
  - 種目ごとの **固定セッティングメモ**（シート高さ・ピン位置・グリップ幅など）を毎回表示・編集できます。
  - **過去最高重量・推定 1RM・同重量最多回数**（自重種目は最多回数）の自己ベスト更新をセット行（`★PR`）・種目ヘッダー・成果サマリーへ即時表示します。
  - 種目メニューから **別種目へのその場差し替え**、画面を離れない **種目の直近履歴シート確認**、メイン重量からの **ウォームアップセット一括追加** が行えます。
  - 入力中の筋力セットでは **クイック調整バー**（`±2.5kg` / `±5lbs`・`±1回`）や、バーベル種目の **プレート計算機** が使えます。
  - 隣り合う種目を **スーパーセット** としてまとめ、交互に入力できます。
  - 各セットの `…` メニューから **メモ・RIR（あと何回できそうだったか）・セット種別（通常 / ウォームアップ / ドロップ）** を記録できます。セット・種目・日別記録・テンプレートの削除は確認ダイアログなしで即時に実行でき（スマートフォンではセット行の左スワイプ削除にも対応）、削除直後は画面下部のトーストから **元に戻す** ことができます。
  - 同じ日の最初と最後に同じ種目を行っても「1回目・2回目」として別々に残せます。日付を間違えて入力した場合は、専用操作から別の日へ移動・統合できます。
  - 記録画面上部で重量の `kg` / `lbs` 表示と、有酸素運動の `分` / `秒` 入力を切り替えられます（選択した単位は端末に記憶され、切り替えても内部の保存値は丸め直されません）。

### 3. 休憩タイマーと終了通知を使う

種目を追加すると記録画面の上部に休憩タイマーが表示されます（初期値 3 分）。

- **時間の調整と記憶**: 時間表示をタップすると 1〜5 分のプリセット、`±15秒` / `±30秒`、分・秒の直接指定で変更できます。種目ごとに休憩時間を記憶でき、セット完了時の自動開始も切り替えられます。
- **スリープ中もずれない通知と画面消灯防止**: 終了予定時刻との差分でカウントするため、別アプリを開いたり画面をロックしたりしても時間がずれません。ベルのアイコンから通知をオンにしておくと、PWA では **Web Push 通知**、Android アプリ版では **ローカル通知** で休憩終了を知らせます。また、対応ブラウザでは **設定 → 記録中は画面を消灯しない** をオンにして、記録中やタイマー計測中の自動ロックを防ぐこともできます。

### 4. 履歴と分析で振り返る

- **履歴**: 複数日の種目・セット・メモを詳細画面を開かずにそのまま読み返せます。カレンダーの「週」「月」を切り替えて記録のある日にすぐ移動でき、同じ種目の前回記録へも遡れます。
- **分析**: 全体の運動ペース（日別・週別・月別の棒グラフ）と部位別のセット数バランスを確認できます。種目を選ぶと、その種目に合った指標（推定 1RM・最大重量・回数・距離・ペース）の推移グラフと自己ベストが表示されます。
  - 推定 1RM は `重量kg × (1 + 回数 / 40)` の推定値です。総負荷量と推定 1RM にはウォームアップ・自重・アシスト・有酸素を含めません。

### 5. データの書き出し・バックアップ・復元

**設定 → データ** から記録を持ち出せます。

- **分析用JSONを書き出す**: 期間プリセット（直近4週・直近12週・全期間）または任意の開始日・終了日を指定して、筋トレと有酸素運動を 1 ファイルにまとめます。ファイル書き出しだけでなく **分析用JSONをコピー** でそのままクリップボードへコピーすることもでき、外部の AI チャットなどにすぐ貼り付けられます。
- **バックアップを保存 / バックアップから復元**: 全種目・全記録・テンプレート・設定を 1 つの JSON ファイルとして保存・復元できます。復元時は事前に件数プレビューが表示され、確認後にまとめて置き換えます。

より詳しい操作手順や保存競合時の対処法は [使い方とデータ管理](docs/usage.md) にまとめています。

## PWA（ホーム画面に追加）として使う

自宅サーバーや VPS で動かした Workout Log は、**PWA（Progressive Web App）** としてスマートフォンや PC のホーム画面に追加できます。

### PWA にするとできること

- **全画面起動**: ブラウザのアドレスバーなしで、ネイティブアプリに近い画面領域で入力できます。
- **高速起動とオフライン耐性**: Service Worker がアプリ画面と静的アセットをキャッシュするため 2 回目以降の起動が軽快です。ジム内で一時的に電波が切れても、未送信の入力は端末の `localStorage` に下書きとして残り、通信復帰後に保存を再開できます。
- **休憩タイマーの Web Push 通知**: 画面をロックしていても休憩終了時に通知が届きます。
- **OS 共有シートでの書き出し**: 分析用 JSON やバックアップを書き出す際、スマートフォンの PWA では OS の共有シートからそのままファイル保存や他アプリへの共有ができます（PC の PWA では通常のファイルダウンロードで保存されます）。

### 利用条件

PWA のインストールと Web Push 通知を利用するには、**HTTPS**（[推奨構成の Tailscale Serve](#推奨構成自宅サーバーtailscalepwa) など）または `localhost` で開く必要があります。なお、GitHub Pages のデモ版では誤インストールを防ぐため PWA マニフェストと Service Worker を無効化しています。

### ホーム画面への追加手順

- **iPhone / iPad（Safari）**: HTTPS の URL を Safari で開く → 画面下部の共有ボタン → **「ホーム画面に追加」** → 追加したアイコンから起動します（iOS ではホーム画面から起動した PWA でのみ Web Push 通知を利用できます）。
- **Android（Chrome）**: HTTPS の URL を Chrome で開く → 右上のメニュー → **「アプリをインストール」**（または「ホーム画面に追加」）。
- **PC（Chrome / Edge）**: アドレスバー右端のインストールアイコンをクリックしてデスクトップアプリとして追加します。

## まずは手元の PC で動かす

**必要なもの：Docker のみ**（Bun や Node.js のインストールは不要です）。リポジトリを取得し、`compose.yaml` があるフォルダーで次を実行します。

```sh
docker compose up --build -d
```

ブラウザで [http://127.0.0.1:3000/](http://127.0.0.1:3000/) を開き、**「今日の種目を記録」→ 種目を選択 → 重量・回数を入力**します。画面上部に「保存済み」と出れば完了です。

- 停止：`docker compose down`
- 次回起動：`docker compose up -d`
- 記録は Docker ボリューム `workout-data` に保存されます。`docker compose down -v` は記録も消えるため使わないでください。

<details>
<summary>Docker を使わず、ホストの Bun（1.4 以上）で直接起動する場合</summary>

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

終了は `Ctrl+C`、次回は `bun run start` だけで起動できます。記録は `data/workout.db` に保存されます。

</details>

## 推奨構成（自宅サーバー・Tailscale・PWA）

スマートフォン（PWA）と PC で同じ記録を安全に扱うため、自宅 PC や VPS などの閉じたサーバーでアプリを動かし、**Tailscale Serve 経由の HTTPS** で自分の端末からのみ接続する構成を推奨しています。

```mermaid
flowchart LR
  subgraph Devices["利用端末"]
    Phone["スマートフォン<br/>PWA（ホーム画面追加・Web Push）"]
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

- **インターネットへ直接公開しない**: アプリは `127.0.0.1:3000` でのみ待ち受けます（不特定多数へ公開する Tailscale Funnel からのリクエストはサーバー側で拒否します）。
- **HTTPS と端末制限を Tailscale に任せる**: Tailscale Serve で HTTPS を終端すれば、iOS / Android の PWA ホーム画面追加と Web Push 通知がそのまま使え、Tailnet のアクセス制御で自分の端末だけに限定できます。
- **複数端末で同じデータを共有する**: サーバー上の SQLite が唯一の正本になるため、ジムではスマホから記録し、帰宅後に PC の大画面で履歴・分析を振り返れます。

具体的な起動コマンドと Tailscale Serve の設定手順は [開発・運用ガイド（推奨構成と本番配置）](docs/development.md#推奨構成と本番配置) を参照してください。

## Android アプリ版（オフライン完結／サーバー接続切替）

[GitHub Releases（最新版）](https://github.com/shuuuumai96/workout-log/releases/latest) の Assets から署名済み APK（`workout-log-v*.apk`）をダウンロードし、Android 端末でタップしてインストールできます（初回のみブラウザやファイルアプリからの「不明なアプリのインストール」を許可してください）。アップデート時はそのまま上書きでき、端末内の記録や設定は維持されます。

- **オフライン完結モード（初期設定）**: サーバーなしで端末内の IndexedDB に全記録を保存します。記録・履歴・分析・メニュー表・休憩タイマーのローカル通知・Android 共有シートからの JSON 書き出しと復元まで単体で完結します。
- **サーバー接続モード**: **設定 → データ → 保存先** からサーバー URL（Tailscale HTTPS やローカル LAN 等）を入力し、「接続を確認」で疎通を確かめて切り替えられます。
- **データ引き継ぎ**: 保存先を切り替える際に **「今の記録をコピーして移行」** をオンにすると、件数を確認したうえでローカル ⇄ サーバー間の全記録を安全にコピーできます。

自分でビルドする場合は [開発・運用ガイド（Android アプリをビルドする）](docs/development.md#android-アプリをビルドする) を参照してください。

## バージョン・利用上の注意・関連ドキュメント

- **現在のバージョン**: **1.9.0**
- **アクセス制限**: アプリ独自のログイン・認証機能はありません。必ずローカル環境または Tailnet などアクセス制限された環境で利用してください。
- **データ保全**: 通信断や保存失敗時は端末に下書きが退避されます。ブラウザのサイトデータを消すと下書きも消えるため、定期的に **設定 → データ → バックアップを保存** から JSON バックアップを取ってください。サーバー運用時の SQLite オンラインバックアップ手順は開発・運用ガイドに記載しています。

詳細なドキュメントはこちらを参照してください。

- [使い方とデータ管理](docs/usage.md) — 入力ルール、保存競合の解決、JSON 書き出し・復元、Android 版の保存先切替
- [開発・運用ガイド](docs/development.md) — Docker Compose での開発、テスト・Lint、SQLite バックアップ、Tailscale Serve 構築、Android ビルド
- [要件定義書](docs/requirements.md) ・ [基本設計書](docs/basic-design.md) ・ [詳細設計書](docs/detailed-design.md) ・ [ソース構成](docs/architecture.md)

## ライセンス

[GNU AGPLv3](LICENSE)
