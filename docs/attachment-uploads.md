# 再開可能な添付アップロード

Web/CLI は新APIを使用し、旧POST APIも互換用に残します。最大は1ファイル5,000,000,000 bytes。通信単位は既定1 MiB、保存単位は従来の1 MiB。各受信チャンクのSHA-256を照合し、既存の暗号化保存関数で保存します。受信記録と暗号化データは同一DBトランザクションで確定します。最終処理は受信番号とDB保存番号を検証して公開するため、巨大な結合ファイルを作りません。DB破損時のAES-GCM検証は従来通りダウンロード時にも実行されます。

- Webは既定2並列、最大3回の追加リトライ。ファイル単位で処理し、既存のフォルダ相対パスを保持します。
- 一時停止・通信障害後は再開ボタンを利用。ページを閉じた場合は同じブラウザで同じファイルを再選択してください。受信済み部分のSHA-256を比較します。ブラウザストレージを消した場合は再開情報が失われます。iOS等でバックグラウンド転送は保証しません。
- CLIはメモリに1チャンクずつ読み込み、逐次送信と最大3回の追加リトライを実施します。CLIのプロセス終了後の再開操作は未対応です。失敗時はサーバー側の有効期限で清掃されます。
- 新APIの未完了データは最終チャンク受領から24時間で失効し、定期処理（15分間隔）で物理削除されます。完了済みファイルは削除しません。旧APIは従来の3時間。キャンセル時は未確定データを削除します。通信が切れた状態でのキャンセルは再接続または期限切れで処理されます。
- 現行は単一管理者モデルのため、アップロードID単独で認証せず、既存の管理者認証・ノートロックを毎回適用します。再ログイン後にもノートを解除すれば再開できます。
- 未完了の予約容量は既定10 GB、同時に最大32セッション。確定済みファイルの総容量制限ではありません。DB、WAL、バックアップ用の空き容量は別途確保してください。

## 設定

`.env`（Composeでも反映）:

```dotenv
UPLOAD_CHUNK_MIB=1
UPLOAD_CONCURRENCY=2
UPLOAD_MAX_PENDING_GB=10
```

チャンクサイズ1〜32 MiB、並列数1〜4、予約容量5〜100 GB。

### HTTP 413 が表示される場合

プロキシが受け付けるリクエスト本文の上限を確認してください。上限が 1 MiB の場合は、旧版の `.env` にある `UPLOAD_CHUNK_MIB=10` を `UPLOAD_CHUNK_MIB=1` に変更し、`docker compose up -d --build --wait app` で反映します。v0.4.2 以降では未指定でも 1 MiB になります。ファイル全体の上限は変わりません。

Web 版で「再開」を押すか、同じブラウザで同じファイルを選び直してください。サーバーがまだチャンクを受け取っていなければ、再開時に小さい設定が適用されます。受信済みのチャンクがある場合は、進捗を守るため元のサイズを維持します。そのサイズがプロキシの上限を超える場合は、上限を調整するか「最初から」で送信し直してください。

## Nginx / Cloudflare

Cloudflareのプロキシは有効のままで運用できます。既存のHTTPS serverブロックの `location /` に以下を適用する例（既存の proxy_pass・認証・ヘッダー設定は保持）。最大チャンクを32 MiBに設定する場合は下記40mを維持してください。旧CLIの巨大単一リクエストまで許可する設定ではありません。

```nginx
client_max_body_size 40m;
client_body_timeout 120s;
proxy_http_version 1.1;
proxy_request_buffering off;
proxy_send_timeout 120s;
proxy_read_timeout 120s;
```

`sudo nginx -t && sudo systemctl reload nginx`。Cloudflareのゾーン側Maximum Upload Sizeがチャンクより大きいこと、APIへのキャッシュ強制ルールがないことも確認してください。Cloudflare自身のタイムアウトはNginx設定では変更できません。低速回線ではチャンクを小さくしてください。

更新前にDBと暗号鍵をバックアップし、`docker compose up -d --build --wait` でアプリを更新します。マイグレーション11を適用します。古い版は新しいマイグレーション番号を認識しないため、ロールバックは更新前DBの復元が必要です。バックアップ後の変更は失われる可能性があります。

## API

`/api/notes/{id}/attachment-uploads/{uploadId}`（クライアント生成UUID）:

- POST: `{filename, relative_path, size_bytes}` で開始・再取得。`{id,size_bytes,chunk_bytes,concurrency,received:[{part_index,digest}],complete,attachment?}` を返す。
- GET: 同じ状態を取得。
- PUT `/{index}?sha256=...`: 0始まりの番号。application/octet-stream。長さとハッシュが一致する再送は冪等。
- POST `/complete`: 欠損がないとき保存確定。旧アップロードと同じ添付レスポンス。
- DELETE: 未完了データの中止。確定済みの場合は409。

## 検証

`node --experimental-strip-types --test scripts/attachment-uploads.test.mjs` でSQLiteを使った受信・暗号化復元・異常系を検証。任意の重い試験は `UPLOAD_TEST_LARGE=1 node --experimental-strip-types --test scripts/attachment-uploads.test.mjs`。本番前に `npm ci`, `npm run build`, `npm test`, `npm run lint`, `npm run typecheck`, `cargo test --manifest-path cli/Cargo.toml --locked` を実行してください。実際のCloudflare/Nginx/PostgreSQL経由、PC/iOS/Androidでのファイル選択・フォルダ・一時停止・再開・通信切断、5GBの非圧縮データと既存添付の回帰試験は別途確認が必要です。
