# テスト

| 対象 | 実行方法 |
| --- | --- |
| ビルド・型・書式 | `npm ci`、`npm run build`、`npm run lint`、`npm run format:check` |
| SQLite と API | `npm test` |
| PostgreSQL | テスト用の `PG*` を設定し、`WORKSPACE_TEST_POSTGRES=1 node --test scripts/api.test.mjs`。専用スキーマは終了時に削除 |
| ブラウザ | `npx playwright install chromium`、`npm run test:e2e` |
| Rust | `cd cli` で `cargo fmt --all --check`、`cargo clippy --locked --all-targets`、`cargo test --locked` |
| Compose | 検証用プロジェクトで `docker compose up -d --build --wait`。 `/health` とバックアップ復元を確認 |

## 配布前の確認

1. Windows x64 のクリーン環境で EXE のアイコン、`--version`、`--help` を確認します。
2. CLI と Web の操作が同期し、ノートの編集競合時に一時ファイルが残ることを確認します。
3. `workspace test-notification` とタイマー・期限・予定の通知を確認します。
4. 旧版のダミーDBを別の保存先に復元し、タイマー履歴・ノート・添付を確認します。
