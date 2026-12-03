# テスト

| 対象 | 実行方法 |
| --- | --- |
| ビルド・型・書式 | `npm ci`、`npm run build`、`npm run lint`、`npm run format:check` |
| SQLite と API | `npm test` |
| PostgreSQL | 検証用の `PG*` を設定して `WORKSPACE_TEST_POSTGRES=1 node --test scripts/api.test.mjs` |
| ブラウザ | `npx playwright install chromium`、`npm run test:e2e` |
| Rust | `cd cli` で `cargo fmt --all --check`、`cargo clippy --locked --all-targets`、`cargo test --locked` |
| Compose | 検証用プロジェクトで `docker compose up -d --build --wait`、`/health` と復元を確認 |

## 配布前の確認

- Windows x64 のクリーン環境でアイコン、`--version`、`--help` を確認。
- Web・CLI の同期、ノート競合時の一時ファイル、タイマー・期限・予定の通知を確認。
- 旧版のダミーDBを別の保存先に復元し、タイマー履歴・ノート・添付を確認。
