# テスト

| 検証 | 手順 |
| --- | --- |
| 型・書式・Lint・ビルド | `npm ci`、`npm run typecheck`、`npm run format:check`、`npm run lint`、`npm run build` |
| SQLiteと繰り返し | `npm test`。API CRUD、タイマー、Kiosk、権限、ノート履歴と添付、SQLiteバックアップ復元 |
| PostgreSQL | 使い捨てのテストDBを指定し、`WORKSPACE_TEST_POSTGRES=1 node --test scripts/api.test.mjs`。テストはランダムなスキーマを作成して残す |
| ブラウザ | `npx playwright install chromium` と `npm run test:e2e` |
| Rust | `cd cli` で `cargo fmt --all --check`、`cargo clippy --locked --all-targets`、`cargo check --locked`、`cargo test --locked`、`cargo build --release --locked` |
| Docker | 空のテストプロジェクトで `docker compose up -d --build --wait`、`/health`、ダンプを別DBへ復元 |

## 配布前の手動確認

1. RustとVisual Studio Build ToolsのないWindows x64でZIPを展開します。`PersonalWorkspace-Ver.<バージョン>.exe` のアイコンと、`--version`、`--help` で起動できることを確認します。DLL不足時はMicrosoftのランタイムを導入し、必要になったDLLと条件を記録します。
2. 使い捨てのサーバーへCLIからログインし、メニューで操作後にWebへ反映されるか確認します。v0.2.0 CLI ↔ v0.2.1サーバー、v0.2.1 CLI ↔ v0.2.0サーバーの両方で確認します。
3. 外部エディタでノートを保存します。CLIで開いたままWebで先に更新した際に、CLIが競合を表示し一時ファイルに変更を残すことを確認します。
4. Windowsの通知設定で許可し、`workspace test-notification` を実行します。次に `workspace menu` を開いたまま短いタイマー、期限タスク、近日の予定を用意し、画面を移動しても通知が届き、同じ起動中に重複しないことを確認します。
5. 旧版から取得したダミーデータのDBを別の保存先に復元して更新します。タスク・予定・ノート・ポモドーロと、v0.2.0の履歴、添付本体を比較します。
