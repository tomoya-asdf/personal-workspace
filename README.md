# Personal Workspace

予定・タスク・ノート・集中時間を管理する、単一ユーザー向けセルフホストアプリです。Web と Rust CLI で同じデータを使います。

## 起動

### Docker / PostgreSQL

```sh
cp .env.example .env
# APP_PASSWORD と POSTGRES_PASSWORD に別々のランダム値を設定
docker compose up -d --build --wait
```

PowerShell では `Copy-Item .env.example .env` を使います。[http://127.0.0.1:8080](http://127.0.0.1:8080) を開き、`APP_PASSWORD` でログインします。

### Node.js / SQLite

```sh
npm ci
npm run build
# .env を作成し、APP_PASSWORD を設定
node --env-file=.env --experimental-strip-types src/server.ts
```

Node.js のバージョンは [.node-version](.node-version)、設定例は [.env.example](.env.example) を参照してください。

## 使い方

- **予定・タスク** — 共有カテゴリ、繰り返し、カンバンに対応。タスクをカレンダーの日付にドロップすると予定を作れます。
- **ノート** — Markdown、添付、履歴、ゴミ箱に対応。階層は `仕事/会議` のように指定します。
- **プロジェクト** — 関連するタスク・予定・ノートと週・月の工数を確認できます。
- **横断検索** — タスク・予定・ノート・プロジェクトをまとめて検索し、結果から各項目を開けます。
- **集中タイマー** — タスクの「集中」から開始できます。初期値は集中25分を4回、間に短休憩5分、最後に長休憩15分です。休憩は自動で始まり、次の集中は「開始」を押すまで待ちます。「設定 → ポモドーロ設定」で各時間と自動開始を変更できます。設定は次のサイクルから反映されます。
- **Kiosk** — 管理画面で登録コードを発行し、10分以内に端末の `/kiosk` で入力します。「Kioskに表示する」を選んだ項目を閲覧できます。

メニューボタンでサイドバーを収納できます。ノートの並び順と「設定 → タイマーの音」はブラウザごとに保存します。開始・各フェーズの終了・毎秒の古時計音を選べます。画面を開いて操作すると音が有効になります。

タイマーの「リセット」は現在のフェーズを開始待ちに戻します。自然に終わった集中だけを完了回数に加え、工数には途中終了やスキップまでの実績も含めます。

### ホーム画面に追加して通知を受け取る

1. HTTPS で開き、ブラウザのメニューからホーム画面に追加します。iOS・iPadOS 16.4 以降は追加したアイコンから開きます。[WebKit の対応条件](https://webkit.org/blog/13878/)
2. ログイン後、「設定 → プッシュ通知」で端末を登録し、通知を許可します。
3. 「テスト通知」で受信を確認します。通知設定は全端末共通と端末別に保存できます。

通知の表示は OS・ブラウザの設定に依存します。タイマー通知は発生から5分で失効し、明示的なログアウトでそのブラウザの購読が解除されます。

## CLI

[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases) から Windows / Linux x64 版を取得できます。接続やコマンドは [CLI README](cli/README.md) を参照してください。

```sh
workspace --url http://127.0.0.1:8080 menu
workspace timer
```

## 運用

更新前に完全バックアップを取り、同じ DB ボリュームまたは SQLite ファイルで起動します。rclone による外部保存を追加できます。[更新とバックアップ](docs/migration.md)

### VPS で Web Push を有効にする

1. HTTPS で公開し、`APP_ORIGIN` に公開 URL のオリジン（例 `https://workspace.example.com`）を設定します。Cookie に `Secure` が付きます。
2. `node scripts/generate-vapid.mjs` で鍵ペアを一度だけ生成します。`.env` に鍵ペアと `VAPID_SUBJECT=mailto:ops@example.com` を設定します。秘密鍵は読み取り専用の `VAPID_PRIVATE_KEY_FILE` でも指定できます。
3. VPS からブラウザのプッシュ配信先への HTTPS 通信を許可します。`docker compose up -d --build --wait` で再起動し、各端末でテスト通知を確認します。

鍵ペアは安全に保管してください。鍵を変更すると端末の再登録が必要です。

## 開発

```sh
npm ci
npm run build
npm test
npm run lint
cargo test --manifest-path cli/Cargo.toml --locked
```

[構成](docs/architecture.md) · [API](docs/api.md) · [DB](docs/database.md) · [テスト](docs/testing.md) · [リリース](docs/release.md) · [MIT License](LICENSE)
