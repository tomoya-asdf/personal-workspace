# DB設計

PostgreSQLとSQLiteで [`src/db.ts`](../src/db.ts) のスキーマを使用します。IDは文字列、日時はISO 8601。終日予定は日付で保存し、終了日は範囲に含めません。

```mermaid
erDiagram
  TASKS o|--o{ EVENTS : links
  TASKS o|--o{ NOTES : links
  TASKS o|--o{ TIMER_SESSIONS : links
  NOTES ||--o{ NOTE_REVISIONS : snapshots
  NOTES ||--o{ ATTACHMENTS : contains
```

- タスクの削除時に関連IDがNULLになります。タイマー履歴には開始時のタスク名を保持します。
- タスクと予定は `category` にカテゴリ名を保存します。予定の既存行には空文字を追加します。ノートの階層は `folder` の `/` 区切りで表します。
- ノート履歴は `note_id, version` がキーです。ノートを削除すると履歴と添付も削除されます。履歴復元時は添付とKioskの公開設定を維持します。
- 添付本体はBase64でDBに保存します。
- `sessions` と `kiosk_devices` はハッシュと期限・解除状態を持ちます。
- 既存スキーマへの追加とトリガーは [移行手順](migration.md) を参照してください。
