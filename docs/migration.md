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
