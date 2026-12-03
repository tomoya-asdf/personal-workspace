# DB設計

PostgreSQL と SQLite は [共通マイグレーション](../src/database/migrations/) を使います。日時は ISO 8601、終日予定は日付で保存し、終了日は範囲に含めません。

```mermaid
erDiagram
  PROJECTS o|--o{ TASKS : groups
  PROJECTS o|--o{ EVENTS : groups
  PROJECTS o|--o{ NOTES : groups
  PROJECTS o|--o{ TIMER_SESSIONS : groups
  PROJECTS o|--o{ TASK_SERIES : groups
  TASK_SERIES o|--o{ TASKS : generates
  TASKS o|--o{ TASKS : parent
  TASKS ||--o{ TASK_CHECKLIST : contains
  TASKS ||--o{ TASK_DEPENDENCIES : requires
  TASKS o|--o{ EVENTS : links
  TASKS o|--o{ NOTES : links
  TASKS o|--o{ TIMER_SESSIONS : links
  TIMER_CYCLES o|--o{ TIMER_SESSIONS : contains
  PUSH_DEVICES ||--o{ PUSH_DELIVERIES : receives
  PUSH_DEVICES ||--o{ PUSH_DEVICE_PREFERENCES : configures
  NOTES ||--o{ NOTE_REVISIONS : snapshots
  NOTES ||--o{ ATTACHMENTS : contains
```

- タスクやプロジェクトを削除すると関連IDを解除します。タイマー履歴には開始時のタスク名が残ります。
- ノートのゴミ箱は `deleted_at` で管理します。完全削除で履歴と添付も削除します。添付本体は Base64 で保存します。
- 繰り返しタスクは `series_id, occurrence_date`、タイマーの稼働・開始待ちは `active_slot` で一意にします。
- 配信はイベントと端末の組み合わせで一意にします。端末を削除すると設定とキューも消えます。購読鍵はDBのバックアップに、VAPID 秘密鍵はデプロイ側に保管します。

| バージョン | 変更 |
| --- | --- |
| 1 | 初期スキーマと旧DBの取り込み |
| 2 | ノートのゴミ箱 |
| 3 | プロジェクト、タスクの依存関係・繰り返し |
| 4 | ポモドーロのサイクル、Web Push |
| 5 | タイマー設定、長休憩・開始待ち・経過ミリ秒 |
| 6 | セッションの最終利用日時、ログイン・Kiosk 登録の試行制限 |

起動時に未適用分を順に実行し、`schema_migrations` に記録します。適用はDBロックで直列化し、失敗時はロールバックします。バージョン5への更新時、進行中のサイクルは従来の進み方を引き継ぎます。
