# 更新・バックアップ・復元

## v0.1.0 / v0.2.0から更新

1. 実行中のバージョン、Composeのプロジェクト名とボリューム、または `SQLITE_PATH` を控え、完全バックアップを取得します。
2. バックアップを別のDBに復元してから更新版を試します。予定、タスク、ノート、履歴、添付のダウンロード、ポモドーロ履歴を確認します。
3. アプリのソースを更新します。Composeでは同じプロジェクト名で `docker compose up -d --build --wait`。SQLiteでは `npm ci && npm run build` の後、同じ `SQLITE_PATH` で再起動します。
4. v0.2.1では管理セッションの形式が変わるため、ブラウザとCLIで再ログインします。

起動時に [バージョン順](database.md) にマイグレーションを実行します。適用記録がない既存DBは初期バージョンから取り込みます。v0.1.0相当の予定に繰り返し項目がない場合は `none` が付きます。v0.2.0の履歴・添付を含む既存行は維持します。更新に失敗した場合は旧版アプリと更新前のバックアップを組み合わせ、別のDBで内容を確認して切り替えてください。

## 自動バックアップ

既定では初回起動時にバックアップを取得し、その後は前回の取得から24時間が経過すると次のバックアップを作ります。稼働中に取得でき、取得に失敗するとログに記録して次の確認時に再試行します。最新7件を保持し、保存に成功した後に古い自動バックアップを削除します。保存先はインスタンスごとに指定してください。

| 環境変数 | 既定値と用途 |
| --- | --- |
| `BACKUP_INTERVAL_HOURS` | `24`。間隔は1〜168時間、`0` で無効 |
| `BACKUP_RETENTION` | `7`。保持する世代数は1〜365件 |
| `BACKUP_DIR` | 直接起動時は作業ディレクトリの `backups/`。Composeは `workspace_backups` ボリュームの `/app/backups` |

SQLiteでは `.sqlite`、PostgreSQLでは `.dump` が生成されます。完全バックアップにはゴミ箱、添付本体、編集履歴、認証関連のデータが含まれます。直接起動でPostgreSQLを使う場合は、サーバーと同じか新しいメジャーバージョンの `pg_dump` を `PATH` に配置し、アプリと同じ `PG*` 環境変数で接続します。

Composeから取り出すには、`docker compose exec -T app ls /app/backups` でファイル名を確認し、`docker compose cp app:/app/backups/<ファイル名> ./workspace.dump` を実行します。自動バックアップの復元には以下と同じ手順を使えます。

## PostgreSQL

同時に編集が行われない時間帯にダンプし、認証情報を含むファイルとして保管します。PowerShell 5.1でのバイナリリダイレクトを避けるため、例ではコンテナ内に一時ファイルを作成してコピーします。

```sh
docker compose exec -T db pg_dump -U workspace -Fc -f /tmp/workspace.dump workspace
docker compose cp db:/tmp/workspace.dump ./workspace.dump
docker compose exec -T db rm /tmp/workspace.dump
```

復元は既存DBを上書きせず、新しいDBを指定します。名前がすでに存在する場合は別の名前を選びます。

```sh
docker compose cp ./workspace.dump db:/tmp/workspace.dump
docker compose exec -T db createdb -U workspace workspace_restored
docker compose exec -T db pg_restore -U workspace --exit-on-error -d workspace_restored /tmp/workspace.dump
docker compose exec -T db rm /tmp/workspace.dump
```

テスト起動で `PGDATABASE=workspace_restored` を指定します。Composeの既定は `workspace` です。復元先に切り替える際は `.env` の `PGDATABASE` を変更し、元のボリュームとDBを保持します。既存ボリュームのDBユーザーのパスワードは `.env` を変更しても更新されないため、PostgreSQL側で変更してアプリ設定を揃えます。

## SQLite

Node.jsのバックアップAPIはWALの確定済みデータを含むスナップショットを単一ファイルに保存します。出力名は存在しないパスを指定してください。以下は既定の保存先の例です。

```sh
node --input-type=module -e "import {DatabaseSync,backup} from 'node:sqlite'; const db=new DatabaseSync('data/workspace.sqlite',{readOnly:true}); try { await backup(db,'backups/workspace.sqlite'); } finally { db.close(); }"
```

先に `backups/` を作成します。復元はバックアップを新規ファイルへコピーして `SQLITE_PATH` を設定し、DBを別のパスで起動します。元のDBファイルとWALはそのまま保持してください。

## JSONエクスポート

タスク、予定、通常一覧のノートとその編集履歴・添付メタデータ、タイマー履歴を出力します。完全バックアップにはゴミ箱、添付本体、Kiosk登録とセッション、復元用のスキーマも含まれます。JSONのインポート機能はありません。
