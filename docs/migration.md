# 更新・バックアップ・復元

## 更新

1. 現在のコミット、`.env`、DB の保存先を控え、[PostgreSQL](#postgresql) または [SQLite](#sqlite) の完全バックアップを取ります。Compose は運用中の `-p`、`-f`、`--env-file` を引き継ぎます。
2. `git pull --ff-only` で更新し、`docker compose up -d --build --wait` を実行します。SQLite は `npm ci`、`npm run build` の後、同じ `SQLITE_PATH` で再起動します。
3. 起動時に [DBマイグレーション](database.md) が適用されます。`/health`、既存のノート・添付・タイマー履歴を確認します。旧版から v0.2.1 をまたぐ場合は Web と CLI で再ログインします。

バックアップに失敗した場合は更新を中断します。切り戻す場合は、更新前のバックアップを別DBに復元し、旧コミットでそのDBを使って起動します。移行後のDBも保管してください。

## 自動バックアップ

初回起動時にバックアップを取得し、以降は既定で24時間ごとに最新7件を保存します。

| 設定 | 既定値と用途 |
| --- | --- |
| `BACKUP_INTERVAL_HOURS` | 24。1〜168時間、0で無効 |
| `BACKUP_RETENTION` | 7世代。1〜365 |
| `BACKUP_DIR` | 直接起動は `backups/`。Compose は `workspace_backups` の `/app/backups` |

Compose では `docker compose exec -T app ls /app/backups` で名前を確認し、`docker compose cp app:/app/backups/<ファイル名> ./workspace.dump` で取得します。直接起動の PostgreSQL は、DB と同じか新しいメジャー版の `pg_dump` を使います。

### 外部バックアップ

既定は無効です。ローカルへの自動バックアップは引き続き動作します。

1. 別ホストの SFTP や S3 互換ストレージを rclone に登録し、その上に `crypt` リモートを設定します。設定ファイルと暗号鍵は復元に必要です。[rclone crypt](https://rclone.org/crypt/)
2. `.env` に `BACKUP_REMOTE_ENABLED=true`、`BACKUP_REMOTE=workspace-crypt:backups`、`BACKUP_RCLONE_CONFIG=/run/secrets/rclone.conf` を設定します。Compose では次の上書き設定を追加し、`-f compose.yaml -f <上書き設定>` で起動します。直接起動では rclone を PATH に置き、設定ファイルの絶対パスを指定します。

   ```yaml
   services:
     app:
       volumes:
         - /srv/workspace/secrets/rclone.conf:/run/secrets/rclone.conf:ro
   ```

   ファイルはコンテナの `node` ユーザーが読める権限にし、Git に含めないでください。
3. `rclone lsf workspace-crypt:backups --config <設定ファイル>` で転送を確認します。復元時は `rclone copyto workspace-crypt:backups/<ファイル名> ./workspace.dump --config <設定ファイル>` で取得し、下記の DB 別手順を使います。

外部コピーに失敗すると、起動時と最長1時間間隔で再試行します。その間はローカル世代を保持します。外部側の保存期間は転送先で設定してください。[rclone copy](https://rclone.org/commands/rclone_copy/)

## PostgreSQL

更新直前のバックアップでは、`docker compose stop app` で書き込みを止めます。以下は DB 名が `workspace` の例です。ダンプ先は未使用のファイル名を選び、アクセス権を制限してください。

```sh
docker compose exec -T db pg_dump -U workspace -Fc -f /tmp/workspace.dump workspace
docker compose exec -T db pg_restore --list /tmp/workspace.dump
docker compose cp db:/tmp/workspace.dump ./workspace.dump
docker compose exec -T db rm /tmp/workspace.dump
```

復元は新しいDBに行います。

```sh
docker compose cp ./workspace.dump db:/tmp/workspace.dump
docker compose exec -T db createdb -U workspace workspace_restored
docker compose exec -T db pg_restore -U workspace --exit-on-error -d workspace_restored /tmp/workspace.dump
docker compose exec -T db rm /tmp/workspace.dump
```

`.env` の `PGDATABASE=workspace_restored` を指定して起動します。DBパスワードを変更するときは PostgreSQL のロールと `.env` の両方を更新します。

## SQLite

`backups/` を用意し、WALの確定内容を含むスナップショットを未使用のパスに保存します。

```sh
node --input-type=module -e "import {DatabaseSync,backup} from 'node:sqlite'; const db=new DatabaseSync('data/workspace.sqlite',{readOnly:true}); try { await backup(db,'backups/workspace.sqlite'); } finally { db.close(); }"
```

復元時はバックアップを新規ファイルへコピーし、`SQLITE_PATH` に指定します。元のDBとWALは保管してください。

## JSONエクスポート

JSON は閲覧や持ち出し用です。復元には、ゴミ箱、添付本体、履歴、端末登録・認証関連のデータを含む完全バックアップを使います。
