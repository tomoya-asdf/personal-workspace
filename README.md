# Personal Workspace

AI クライアントからの接続は [MCP Server の設定・ツール一覧](docs/mcp.md) を参照してください。

目標・プロジェクト・予定・タスク・ノート・集中時間を管理する個人向け Web・CLI アプリです。

## 起動

### Docker / PostgreSQL

```sh
cp .env.example .env
# APP_PASSWORD、POSTGRES_PASSWORD、STORAGE_ENCRYPTION_KEY に別々のランダム値を設定
docker compose up -d --build --wait
```

PowerShell では `Copy-Item .env.example .env` を使います。ログインには `APP_PASSWORD` を入力します。[起動画面](http://127.0.0.1:8080)

### Node.js / SQLite

```sh
npm ci
npm run build
# .env を作成し、APP_PASSWORD を設定
node --env-file=.env --experimental-strip-types src/server.ts
```

[Node.js バージョン](.node-version) · [環境変数の例](.env.example)

## 使い方

- **目標**に期限と達成状況を設定し、関連タスクの完了数を確認できます。関連プロジェクトも直接追加・閲覧できます。
- **プロジェクト**で上位目標を設定し、関連項目や週・月の工数を確認します。
- **予定・タスク**はカテゴリ分けや繰り返しに対応します。タスクはカンバンで管理でき、日付にドロップすると予定になります。予定の編集画面で開始前の通知時間を設定できます。
- **ノート**は Markdown、添付、履歴、ゴミ箱、階層フォルダ（`仕事/会議` など）に対応します。本文とプレビューのスクロールが同期します。「閲覧専用で開く」で `/window=notes-viewonly` を表示します。
- ノートの「パスワード設定」と添付一覧で個別にロックできます。添付には任意形式のファイルやフォルダを1回最大5 GB（5,000,000,000バイト）まで追加できます。フォルダ内のファイルは相対パス付きで表示され、各ファイルをダウンロードできます。空のフォルダは保存されません。
- 添付本体は1 MiB単位で圧縮・AES-256-GCM暗号化して保存します。解除したノート・添付は現在のログインセッションで最長1時間閲覧できます。ロック中も名前・フォルダは表示されます。
- **横断検索**で目標、プロジェクト、タスク、予定、ノートを探せます。
- **Kiosk** は発行したコードを10分以内に `/kiosk` へ入力すると、公開項目を表示します。

iPhone では上部の固定メニューを横に、PC ではサイドバーを縦にスクロールできます。カラーモード（「設定 → 外観」）、サイドバーの開閉、ノートの並び順はブラウザごとに保存されます。

### 集中タイマー

タスクの「集中」から開始します。既定は集中25分を4回、短休憩5分、長休憩15分です。休憩は自動、次の集中は手動で始まります。「設定 → ポモドーロ設定」の変更は次のサイクルから有効です。

自然に終わった集中を完了回数に数え、途中終了やスキップまでの時間も工数に含めます。音は「設定 → タイマーの音」でブラウザごとに選べます。

### ホーム画面に追加して通知を受け取る

1. HTTPS で開き、ホーム画面に追加します。iOS・iPadOS 16.4 以降は追加したアイコンから開きます。[WebKit の対応条件](https://webkit.org/blog/13878/)
2. 「設定 → プッシュ通知」で端末を登録し、「テスト通知」で受信を確認します。
3. 予定を作成・編集して「予定通知」に0〜10080分を指定します。0は開始時刻、空欄は通知なし、終日予定は日本時間の午前0時を基準にします。通知には予定名が表示されます。

## CLI

Windows・Linux x64 版を配布しています。[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases) · [CLI の使い方](cli/README.md)

```sh
workspace --url http://127.0.0.1:8080 menu
workspace timer
```

## 運用

更新前に DB をバックアップしてください。外部バックアップは既定でオフです。[更新・バックアップ・復元](docs/migration.md)

### 添付アップロード（Cloudflare / Nginx）

WebとCLIは分割送信に対応します。[再開・容量・プロキシ設定](docs/attachment-uploads.md) を参照してください。

### VPS で Web Push を有効にする

1. HTTPS で公開し、`APP_ORIGIN` に公開オリジンを指定します。
2. `node scripts/generate-vapid.mjs` で一度だけ鍵を生成し、`.env` に鍵と `VAPID_SUBJECT=mailto:ops@example.com` を指定します。秘密鍵は読み取り専用の `VAPID_PRIVATE_KEY_FILE` でも指定できます。
3. VPS からプッシュ配信先への HTTPS 通信を許可して再起動します。鍵を変更した場合は端末を再登録します。

## 開発

```sh
npm ci
npm run build
npm test
npm run lint
cargo test --manifest-path cli/Cargo.toml --locked
```

[構成](docs/architecture.md) · [API](docs/api.md) · [DB](docs/database.md) · [テスト](docs/testing.md) · [リリース](docs/release.md) · [MIT License](LICENSE)
