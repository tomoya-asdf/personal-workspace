# 更新・バックアップ・復元

## 更新

1. コミット・`.env`・DB の保存先を控え、[PostgreSQL](#postgresql) または [SQLite](#sqlite) をバックアップします。失敗時は中断します。
2. `git pull --ff-only` 後に起動します。Compose は `docker compose up -d --build --wait` と既存の `-p`、`-f`、`--env-file` を使います。SQLite は `npm ci` と `npm run build` を実行し、同じ `SQLITE_PATH` を使います。
3. 起動時の[移行](database.md)後、`/health` と既存データを確認します。v0.2.1 より前からの更新では Web と CLI で再ログインします。

切り戻す場合は、更新前のバックアップを別DBに復元して旧コミットで起動します。移行後のDBも保管します。

## 自動バックアップ

既定は24時間ごとに最新7件を保存します。

- 間隔は `BACKUP_INTERVAL_HOURS`（1〜168時間、0で無効）、件数は `BACKUP_RETENTION`（1〜365件）で設定します。
- 保存先は `BACKUP_DIR`（直接起動は `backups/`、Compose は `/app/backups`）です。
- Compose では `docker compose cp app:/app/backups/<ファイル名> .` で取得できます。

### 外部バックアップ

既定はオフです。有効にする場合は SFTP や S3 互換ストレージに rclone の `crypt` リモートを作り、鍵と設定ファイルを保管します。[rclone crypt](https://rclone.org/crypt/)

```dotenv
BACKUP_REMOTE_ENABLED=true
BACKUP_REMOTE=workspace-crypt:backups
BACKUP_RCLONE_CONFIG=/run/secrets/rclone.conf
```

Compose の上書き設定で秘密ファイルを読み取り専用にマウントします。コンテナの `node` ユーザーに読み取り権限を付けます。直接起動の場合は rclone を PATH に置き、設定ファイルの絶対パスを指定します。

```yaml
services:
  app:
    volumes:
      - /srv/workspace/secrets/rclone.conf:/run/secrets/rclone.conf:ro
```

`-f compose.yaml -f <上書き設定>` で起動します。保存期間は転送先で設定します。転送に失敗するとローカル世代を保持し、起動時と最長1時間間隔で再試行します。

```sh
rclone lsf workspace-crypt:backups --config <設定ファイル>
rclone copyto workspace-crypt:backups/<ファイル名> ./workspace.dump --config <設定ファイル>
```

## PostgreSQL

更新前は `docker compose stop app` で書き込みを止めます。以下は DB 名が `workspace` の例です。ダンプはアクセス制限して保管します。

```sh
docker compose exec -T db pg_dump -U workspace -Fc -f /tmp/workspace.dump workspace
docker compose exec -T db pg_restore --list /tmp/workspace.dump
docker compose cp db:/tmp/workspace.dump ./workspace.dump
docker compose exec -T db rm /tmp/workspace.dump
```

復元は新規DBへ行い、`.env` に `PGDATABASE=workspace_restored` を指定して起動します。

```sh
docker compose cp ./workspace.dump db:/tmp/workspace.dump
docker compose exec -T db createdb -U workspace workspace_restored
docker compose exec -T db pg_restore -U workspace --exit-on-error -d workspace_restored /tmp/workspace.dump
docker compose exec -T db rm /tmp/workspace.dump
```

## SQLite

`backups/` を用意し、WAL を含むスナップショットを新規パスに保存します。

```sh
node --input-type=module -e "import {DatabaseSync,backup} from 'node:sqlite'; const db=new DatabaseSync('data/workspace.sqlite',{readOnly:true}); try { await backup(db,'backups/workspace.sqlite'); } finally { db.close(); }"
```

復元時はバックアップのコピーを `SQLITE_PATH` に指定します。元のDBとWALは保管します。

## JSONエクスポート

JSON は閲覧・持ち出し用です。復元にはゴミ箱・添付本体・履歴・認証データを含む完全バックアップを使います。
