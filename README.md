# Personal Workspace

予定・タスク・ノート・集中時間をひとつのサーバーで管理する、単一ユーザー向けセルフホストツールです。Webと対話型CLIは同じデータを使います。外部サービスへの登録は不要です。

- 予定と繰り返し、タスクのカンバンとカレンダー配置、共有カテゴリ
- Markdown・リッチテキスト、表・Mermaid・数式、添付、履歴の復元
- ポモドーロ、Windows通知、閲覧専用のKiosk、JSON・ICS出力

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

## WebとKiosk

ノートの編集画面から「ゴミ箱に移動」を選べます。ノート画面の「ゴミ箱」から、添付と編集履歴ごと復元するか、完全に削除できます。

「プロジェクト」画面からタスク・予定・ノートをまとめて参照できます。作業を始めるときは関連タスクの「集中」か、プロジェクト内の「25分集中」を使います。「工数レポート」で、日本時間の週単位・月単位の予定工数、実績工数、完了タスク数を確認できます。

タスクの編集画面では、親タスク、先行タスク、チェックリストを設定できます。進捗率はサブタスクとチェック項目の進み具合から計算します。タスク画面の「繰り返しタスク追加」から毎日・毎週・毎月のタスクを設定できます。「履歴」では生成されたタスクごとに完了状態と完了日時を確認できます。

タスク一覧やカレンダーのタスク欄で「集中」を押すとタイマーが始まります。開始通知を押すと、そのタイマーの画面に移動します。

左メニューから予定・タスク・ノート・ポモドーロを操作します。予定とタスクの登録時には、保存済みカテゴリを選ぶか、新しいカテゴリを入力します。ホーム、カレンダー、タスク、集中タイマー、Kioskでカテゴリを絞り込めます。ノートは `仕事/会議` のように `/` 区切りでフォルダを指定し、ツリーから一覧を絞り込めます。

タスクをカレンダーの日付へドロップすると、予定の編集画面が開きます。Kiosk管理画面で端末登録コードを発行し、表示端末の `/kiosk` に10分以内に入力します。各レコードの「Kioskに表示する」で共有範囲を指定します。端末には専用ブラウザプロファイルを使い、管理者としてのログインは管理端末で行ってください。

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
| `timer` | ポモドーロの操作画面を開く |
| `test-notification` | Windows通知・端末ベルの確認 |
| `update` | GitHub Releasesの更新確認 |

CLIメニューを開いている間、通知をバックグラウンドで監視します。各操作画面で `q` を押すとメニューに戻ります。`WORKSPACE_EDITOR` に Vim、Neovim、Emacs、VS Codeの実行ファイルを指定できます。設定・操作・編集の復旧手順は [CLI README](cli/README.md) を参照してください。

## 更新と運用

- 保存先はComposeの `workspace_db` ボリューム、またはSQLiteのDBファイルです。添付本体もDBに保存します。更新前に完全バックアップを取り、同じ保存先で新しい版を起動します。v0.2.1に更新した後は再ログインしてください。[バックアップ・復元](docs/migration.md)
- 起動しない場合は `docker compose ps`、`docker compose logs app db`、`/health` の順に確認します。以前のDBパスワードを変更する場合は、PostgreSQL側のロールも更新してください。[トラブルシューティング](docs/migration.md)
- 別端末から使うときはHTTPSを設定し、`COOKIE_SECURE=true` を指定してください。PostgreSQLはCompose内で接続します。
- 添付は1ファイル10 MiBまで。Kioskは選択した項目を閲覧できます。予定の繰り返しはシリーズ単位です。CLIの時刻入力は日本時間です。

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
