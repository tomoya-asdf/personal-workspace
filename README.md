# Personal Workspace

予定・タスク・ノート・集中時間をひとつのサーバーで管理する、単一ユーザー向けセルフホストツールです。Webと対話型CLIは同じデータを使います。外部サービスへの登録は不要です。

- 予定と繰り返し、タスクのカンバンとカレンダー配置、共有カテゴリ
- Markdown・リッチテキスト、表・Mermaid・数式、添付、履歴の復元
- ポモドーロ、PWA・Web Push・Windows通知、閲覧専用のKiosk、JSON・ICS出力

```mermaid
flowchart LR
  Web[ブラウザ / Kiosk] --> API[Node.js / TypeScript HTTP API]
  CLI[Rust CLI workspace] --> API
  API --> PG[(PostgreSQL 17 / Docker Compose)]
  API --> SQLite[(SQLite / ローカル)]
```

`src/` はAPIとWebのTypeScript、`public/` は静的ファイル、`vendor/` はエディタのビルド入口、`cli/` はRust、`scripts/` と `tests/` は検証用、`docs/` は設計・運用文書です。

## 起動

最近のChromium、Firefox、Safariで利用できます。Docker利用時はCompose v2以降が必要です。ローカル開発のNode.jsは [.node-version](.node-version)、CLIのビルド環境は [rust-toolchain.toml](rust-toolchain.toml) に記載しています。

### Docker / PostgreSQL

```sh
cp .env.example .env
# .envを開き、APP_PASSWORDとPOSTGRES_PASSWORDに別々の乱数を設定
docker compose up -d --build --wait
```

PowerShellでは `Copy-Item .env.example .env` を使います。ブラウザで [http://127.0.0.1:8080](http://127.0.0.1:8080) を開き、`APP_PASSWORD` でログインします。

### Node.js / SQLite

```sh
npm ci
npm run build
# .envを作成してAPP_PASSWORDを設定する
node --env-file=.env --experimental-strip-types src/server.ts
```

| 環境変数 | 用途 |
| --- | --- |
| `APP_PASSWORD` | 共通の管理パスワード。固有の長いランダム値を設定 |
| `POSTGRES_PASSWORD` | Compose用DBパスワード |
| `BIND_ADDRESS` / `APP_PORT` | Composeの公開先。既定は `127.0.0.1:8080` |
| `HOST` / `PORT` | Node.jsを直接起動するときの待受先 |
| `DB_DRIVER` / `SQLITE_PATH` | 直接起動の既定は `sqlite` / `data/workspace.sqlite`。PostgreSQLは `postgres` と通常の `PG*` 変数を使用 |
| `COOKIE_SECURE` | HTTPSで公開する場合は `true` |
| `BACKUP_INTERVAL_HOURS` / `BACKUP_RETENTION` | 自動バックアップの間隔と保持数。既定は24時間ごとに7件 |
| `BACKUP_DIR` | Node.jsで直接起動するときのバックアップ保存先。既定は `backups/` |
| `VAPID_SUBJECT` | Web Push の連絡先。`mailto:ops@example.com` の形式 |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | インスタンス固有の Web Push 鍵ペア。未設定なら Web Push は無効 |
| `VAPID_PRIVATE_KEY_FILE` | `VAPID_PRIVATE_KEY` の代わりに秘密鍵を読み込むファイル。Compose ではコンテナ内のパス |

## WebとKiosk

ノートの編集画面から「ゴミ箱に移動」を選べます。ノート画面の「ゴミ箱」から、添付と編集履歴ごと復元するか、完全に削除できます。

「プロジェクト」画面からタスク・予定・ノートをまとめて参照できます。作業を始めるときは関連タスクの「集中」か、プロジェクト内の「ポモドーロを開始」を使います。「工数レポート」で、日本時間の週単位・月単位の予定工数、実績工数、完了タスク数を確認できます。

タスクの編集画面では、親タスク、先行タスク、チェックリストを設定できます。進捗率はサブタスクとチェック項目の進み具合から計算します。タスク画面の「繰り返しタスク追加」から毎日・毎週・毎月のタスクを設定できます。「履歴」では生成されたタスクごとに完了状態と完了日時を確認できます。

タスク一覧やカレンダーのタスク欄で「集中」を押すと、そのタスクのポモドーロが始まります。開始時のメッセージを押すと、集中タイマーへ移動します。集中4回で1サイクルです。既定は集中25分、集中の間に短休憩5分、最後に長休憩15分です。「設定」の「ポモドーロ設定」から時間と自動開始を変更できます。初期設定では休憩は自動で始まり、次の集中は「開始」を押すまで待ちます。設定はWebとCLIで共有され、新規サイクルから適用されます。「集中タイマー」では開始時の分数を個別に指定でき、単発の集中・休憩も選べます。

タイマーには現在と次のフェーズ、残り時間、進捗、関連タスク・プロジェクト、サイクルと累計の集中時間が表示されます。「途中終了」はサイクルを終了し、「スキップ」は次のフェーズへ進みます。「リセット」は現在のフェーズを全時間の開始待ちに戻します。これらの操作は完了回数を増やしません。工数には記録済みの集中時間が入り、操作前に実際に集中した時間も含まれます。休憩と一時停止の時間は集計対象外です。

左メニューから予定・タスク・ノート・ポモドーロを操作します。予定とタスクの登録時には、保存済みカテゴリを選ぶか、新しいカテゴリを入力します。ホーム、カレンダー、タスク、集中タイマー、Kioskでカテゴリを絞り込めます。ノートは `仕事/会議` のように `/` 区切りでフォルダを指定し、ツリーから一覧を絞り込めます。

タスクをカレンダーの日付へドロップすると、予定の編集画面が開きます。Kiosk管理画面で端末登録コードを発行し、表示端末の `/kiosk` に10分以内に入力します。各レコードの「Kioskに表示する」で共有範囲を指定します。端末には専用ブラウザプロファイルを使い、管理者としてのログインは管理端末で行ってください。

### ホーム画面に追加して通知を受け取る

1. HTTPS で開きます。iPhone・iPad は iOS・iPadOS 16.4 以降で、Safari の共有メニューから「ホーム画面に追加」し、そのアイコンから開きます。Android は Chrome などの対応ブラウザのメニューで「アプリをインストール」または「ホーム画面に追加」を選びます。インストール操作に対応するブラウザでは設定画面にもボタンが表示されます。[WebKit の対応条件](https://webkit.org/blog/13878/)
2. アプリでログインし、「設定」→「プッシュ通知」で端末名を入力して「この端末を登録」を押し、通知を許可します。端末ごとに繰り返します。
3. 「テスト通知」を押して受信を確認します。テスト通知から設定へ、タイマーの通知から集中タイマーへ移動できます。全端末と端末別の通知種別は「保存」で反映されます。ブラウザで明示的にログアウトするとそのブラウザの購読は解除されます。

対応する OS・ブラウザなら、画面を閉じた後やスリープ中も Web Push を受信できます。OS の通知許可、集中モード、省電力設定、アプリの強制終了や接続状況によって表示時刻は変わります。タイマー通知の有効期限は発生後5分です。端末にアプリデータのオフラインコピーは保存されず、再接続するとサーバーのタイマーと同期します。

## Rust CLI

[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases) の公開版から対応アーカイブと `SHA256SUMS.txt` を取得し、ハッシュを確認して展開します。ワークフローの対象はWindows x64（ZIP）とLinux x64（tar.gz）です。ソースからは `cargo install --path cli --locked` で導入できます。

```sh
workspace --version
workspace --url http://127.0.0.1:8080 menu
```

| コマンド | 動作 |
| --- | --- |
| `menu`（既定） | カレンダー・タスク・ノート・タイマー・端末・エクスポートを操作 |
| `tasks` / `calendar` / `notes` | 一覧を表示 |
| `projects [id]` / `effort [week\|month]` | プロジェクト一覧・詳細 / 工数レポート |
| `view <id>` / `edit <id>` | ブラウザーでノートを閲覧 / 外部エディタで編集 |
| `timer` | Web と同じポモドーロ・単発タイマーの操作画面を開く |
| `test-notification` | Windows通知・端末ベルの確認 |
| `update` | GitHub Releasesの更新確認 |

CLIメニューを開いている間、通知をバックグラウンドで監視します。各操作画面で `q` を押すとメニューに戻ります。`WORKSPACE_EDITOR` に Vim、Neovim、Emacs、VS Codeの実行ファイルを指定できます。設定・操作・編集の復旧手順は [CLI README](cli/README.md) を参照してください。

## 更新と運用

- 保存先はComposeの `workspace_db` ボリューム、またはSQLiteのDBファイルです。添付本体もDBに保存します。更新前に完全バックアップを取り、同じ保存先で新しい版を起動します。v0.2.1に更新した後は再ログインしてください。[バックアップ・復元](docs/migration.md)
- 起動しない場合は `docker compose ps`、`docker compose logs app db`、`/health` の順に確認します。以前のDBパスワードを変更する場合は、PostgreSQL側のロールも更新してください。[トラブルシューティング](docs/migration.md)
- 別端末から使うときはHTTPSを設定し、`COOKIE_SECURE=true` を指定してください。PostgreSQLはCompose内で接続します。
- 添付は1ファイル10 MiBまで。Kioskは選択した項目を閲覧できます。予定の繰り返しはシリーズ単位です。CLIの時刻入力は日本時間です。

### VPS で Web Push を有効にする

1. [完全バックアップ](docs/migration.md) を取得してから、既存の Compose プロジェクトとDBボリュームを使ってアプリを更新します。
2. 信頼できる環境で `node scripts/generate-vapid.mjs` を実行し、鍵ペアを一度だけ生成します。`.env` に `VAPID_SUBJECT` と生成した鍵ペアを設定します。秘密鍵をアプリから読み込める読み取り専用ファイルとしてマウントし、`VAPID_PRIVATE_KEY_FILE` で指定する方法もあります。VPS の `.env` と鍵ファイルは管理者と実行プロセスに必要な権限だけを付け、DBバックアップとは別に保管します。鍵を変更すると端末ごとの再登録が必要です。
3. 既存の HTTPS リバースプロキシを使い、`COOKIE_SECURE=true` を設定します。VPS から購読先への HTTPS アウトバウンド通信を許可します。購読先には Google、Mozilla、Apple、Microsoft のブラウザ配信基盤を使います。配信サービス用の有料アカウントや独自 API キーは不要です。[Apple の配信要件](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)
4. `docker compose up -d --build --wait` で起動します。起動時に未適用のマイグレーションが順番に適用されます。`/health`、既存タイマー履歴、端末のテスト通知とタップ後の遷移を確認します。通知の設定・HTTPS・鍵を変えずにコンテナを再作成しても、端末登録はDBから復元されます。

## 開発

```sh
npm ci
npm run typecheck
npm run format:check
npm run lint
npm run build
npm test
cargo test --manifest-path cli/Cargo.toml --locked
```

[テスト仕様](docs/testing.md) · [アーキテクチャ](docs/architecture.md) · [REST API](docs/api.md) · [DB設計](docs/database.md) · [リリース手順](docs/release.md)

今後はARM64実機の検証、Windows通知の対応環境確認、配布物の来歴証明を進めます。

独自実装は [MIT License](LICENSE) です。依存ライブラリのライセンスは配布物の `licenses/` に同梱します。
