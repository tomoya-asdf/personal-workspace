# DB設計

PostgreSQLとSQLiteで [共通のマイグレーション](../src/database/migrations/) を使用します。IDは文字列、日時はISO 8601。終日予定は日付で保存し、終了日は範囲に含めません。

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

- タスクの削除時に関連IDがNULLになります。タイマー履歴には開始時のタスク名を保持します。
- タスクと予定は `category` にカテゴリ名を保存します。予定の既存行には空文字を追加します。ノートの階層は `folder` の `/` 区切りで表します。
- ノートをゴミ箱に移すと `notes.deleted_at` に削除日時が入ります。復元すると日時を消去し、フォルダ、履歴、添付、Kiosk設定を引き継ぎます。完全削除では外部キーのカスケードで履歴と添付も削除します。
- ノート履歴は `note_id, version` がキーです。編集履歴から本文などを復元すると、新しい版を作成します。
- 添付本体はBase64でDBに保存します。
- `sessions` と `kiosk_devices` はハッシュと期限・解除状態を持ちます。

| バージョン | 内容 |
| --- | --- |
| 1 | 初期スキーマ。従来のバージョン記録がないDBには、不足する列とトリガーを追加して登録 |
| 2 | ノートに削除日時とゴミ箱用のインデックスを追加 |
| 3 | プロジェクト、親子タスク、先行タスク、チェックリスト、繰り返しタスクと完了日時を追加 |
| 4 | ポモドーロのサイクル、タイマー改訂番号、通知端末・設定・配信キューを追加 |
| 5 | ポモドーロの共有設定、長休憩と自動開始、開始待ち・終了理由・経過ミリ秒を追加 |

`schema_migrations` に適用番号・名称・UTCの適用日時を記録します。起動時に未適用のバージョンを順に実行します。PostgreSQLのアドバイザリロックとSQLiteの書き込みトランザクションで、同じDBへの同時適用を直列化します。適用に失敗した場合はスキーマ変更と適用記録をロールバックします。

移行時に既存データの所属は未所属として扱い、完了済みタスクの完了日時には最終更新日時を設定します。タイマーでは開始時の所属をセッションに保持します。プロジェクトを削除すると関連データは未所属になり、親タスクを削除すると子タスクの親IDを解除します。繰り返しタスクは `series_id, occurrence_date` で重複を防ぎます。

マイグレーション4では既存のタイマー行を維持し、サイクルIDを `NULL`、改訂番号を `0` にします。マイグレーション5では既存サイクルの自動開始・終了動作を引き継ぎ、新規サイクルに共有設定と長休憩を適用します。`timer_sessions.active_slot` の一意制約で稼働中または開始待ちのフェーズを1件に制限します。同じ回のスキップやリセットは、別のフェーズとして履歴に保持します。

`push_deliveries` はイベントIDと端末IDで重複を防ぎ、有効期限まで送信状態を保持します。`push_devices` を削除すると端末の通知種別設定と配信キューも削除されます。購読URL・暗号化鍵は完全DBバックアップに含まれるため、バックアップは管理者のみが読めるように保管します。VAPID 秘密鍵はデプロイ側で保管します。
