# 更新・バックアップ・復元

## v0.1.0 / v0.2.0から更新

1. 実行中のバージョン、Composeのプロジェクト名とボリューム、または `SQLITE_PATH` を控え、完全バックアップを取得します。
2. バックアップを別のDBに復元してから更新版を試します。予定、タスク、ノート、履歴、添付のダウンロード、ポモドーロ履歴を確認します。
3. アプリのソースを更新します。Composeでは同じプロジェクト名で `docker compose up -d --build --wait`。SQLiteでは `npm ci && npm run build` の後、同じ `SQLITE_PATH` で再起動します。
4. v0.2.1では管理セッションの形式が変わるため、ブラウザとCLIで再ログインします。

起動時に不足するテーブルや列を追加します。v0.1.0相当の予定に繰り返し項目がない場合は `none` が付きます。v0.2.0の履歴・添付を含む既存行は維持します。更新に失敗した場合は旧版アプリと更新前のバックアップを組み合わせ、別のDBで内容を確認して切り替えてください。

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

タスク、予定、ノート、ノート履歴、タイマー履歴と添付メタデータを出力します。添付本体、Kiosk登録とセッション、復元用のスキーマは完全バックアップに含まれます。JSONのインポート機能はありません。
