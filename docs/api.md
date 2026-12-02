# REST API

成功時は表に記載したステータスとJSONを返します。添付のダウンロードはバイナリを返します。管理APIには `ws_session`、Kiosk APIには `ws_kiosk` Cookieを送信します。両方ともログインまたは端末登録時の `Set-Cookie` で発行します。`/health`、ログイン、端末登録はCookieなしで利用できます。変更リクエストには `X-Workspace: 1` を、JSON本文には `Content-Type: application/json` を付けます。

## エンドポイント

| メソッド・パス | リクエストと成功レスポンス |
| --- | --- |
| `GET /health` | 200 `{ok, version}`。DB疎通確認 |
| `POST /api/login` | `{password}` → 200 `{ok:true}`。管理Cookieの有効期間は14日 |
| `POST /api/logout` | 管理セッションを失効。任意の `push_endpoint` に一致する通知端末も削除 → 200 `{ok:true}` |
| `GET /api/state` | 200 `{projects, task_series, tasks, events, notes, timer, history, server_now}`。ゴミ箱のノートを除く |
| `GET /api/watch` | 200 `{tasks, events, timer, history, server_now}`。期限付きの未完了タスク、予定、稼働中タイマー、完了履歴 |
| `GET /api/export` | 200。形式は `personal-workspace/2`。ノートと履歴・添付メタデータ、タイマー履歴とサイクルを含む |
| `POST /api/{tasks,events,notes}` | 下記の項目 → 201 `{id}` |
| `PUT /api/{tasks,events,notes}/:id` | 下記の項目 → 200 `{ok:true}`。ノート更新は現在の `version` が必要 |
| `DELETE /api/{tasks,events}/:id` | 削除 → 200 `{ok:true}` |
| `DELETE /api/notes/:id` | ゴミ箱へ移動 → 200 `{ok:true}` |
| `GET /api/notes/trash` | 200。削除日時 `deleted_at` の新しい順でノートの配列を返す |
| `POST /api/notes/:id/restore` | ゴミ箱から履歴・添付ごと復元 → 200 `{ok:true}`。本文不要 |
| `DELETE /api/notes/:id/trash` | ゴミ箱にあるノート、履歴、添付を完全削除 → 200 `{ok:true}` |
| `GET /api/notes/:id/revisions` | 200。編集履歴の配列を版番号の降順で返す |
| `POST /api/notes/:id/revisions/:version` | `{version}` の現在版を照合し、パスで指定した履歴を復元 → 200 `{ok:true}` |
| `GET /api/notes/:id/attachments` | 200。添付メタデータの配列 |
| `POST /api/notes/:id/attachments?filename=…` | 最大10 MiBのバイナリ → 201 `{id, filename, mime, size_bytes, url}` |
| `DELETE /api/notes/:id/attachments/:attachmentId` | 添付を削除 → 200 `{ok:true}` |
| `GET /api/attachments/:id` | 200。バイナリを返す。強制ダウンロードは `?download=1` |
| `POST /api/timer/start` | `{mode?, minutes?, kind?, task_id?, project_id?, break_minutes?, rounds?}` → 200。稼働中のフェーズを返す |
| `POST /api/timer/action` | `{id, action, revision?}`。`start`、`pause`、`resume`、`stop`、`skip`、`reset` → 200。次の状態、終了時は `null` |
| `GET /api/timer/preferences` | 200。単一ユーザーの共有設定 |
| `PUT /api/timer/preferences` | 分数と自動開始を部分更新 → 200。更新後の設定 |
| `GET /api/notifications` | 200 `{public_key, preferences, devices}`。公開鍵は無効時 `null`。端末一覧には購読URLや購読鍵を含めない |
| `PUT /api/notifications` | `{preferences}` → 200 `{ok:true}`。全端末の通知種別を変更 |
| `POST /api/notifications/devices` | `{name, public_key, subscription}` → 200 `{id}`。購読は `PushSubscription.toJSON()` の形式。同じURLは既存端末を更新 |
| `PUT /api/notifications/devices/:id` | `{name?, enabled?, preferences?}` → 200 `{ok:true}` |
| `DELETE /api/notifications/devices/:id` | 端末と配信キューを削除 → 200 `{ok:true}` |
| `POST /api/notifications/devices/:id/test` | 有効な端末への送信を予約 → 202 `{queued:true}`。端末ごとに30秒間隔 |
| `GET /api/devices` | 200。端末一覧 |
| `POST /api/devices` | `{name}` → 201 `{id, code, expires_at}`。コードは10分間有効 |
| `DELETE /api/devices/:id` | 端末登録を失効 → 200 `{ok:true}` |
| `POST /api/kiosk/pair` | `{code}` → 200 `{ok:true}` とKiosk Cookie |
| `GET /api/kiosk/state` | 200 `{device, tasks, events, notes, server_now}`。公開対象のデータを返す |
| `POST /api/kiosk/logout` | 端末登録を失効 → 200 `{ok:true}` |
| `GET /api/projects` | 200。プロジェクトの配列 |
| `POST /api/projects` | `{name, description?}` → 201 `{id}`。名前は100文字、説明は5000文字まで |
| `PUT /api/projects/:id` | `{name, description?}` → 200 `{ok:true}` |
| `DELETE /api/projects/:id` | 200 `{ok:true}`。関連レコードの `project_id` を解除 |
| `GET /api/task-series` | 200。繰り返し設定の配列 |
| `POST /api/task-series` | `{title, first_due_date, repeat_rule?, repeat_until?, description?, priority?, category?, project_id?, estimate_minutes?}` → 201 `{id}` |
| `PUT /api/task-series/:id` | `{enabled: boolean}` → 200 `{ok:true}`。停止または再開 |
| `GET /api/effort?period=week&date=YYYY-MM-DD` | 200 `{start_date, end_date, rows}`。期間は `week` または `month`、日付の既定は日本時間の当日 |

## レコードの入力

- 共通項目は `title`（必須、200文字以内）と `kiosk`（省略時は非公開）。フラグの有効値は `true` または `1` で、DBからは `0` または `1` を返します。
- タスクには `description`、`status`（`todo`、`doing`、`done`）、`priority`（`low`、`normal`、`high`）、`due_date`（`YYYY-MM-DD`）、`estimate_minutes`（0〜100000）、`category` を指定できます。
- 予定には `start_at` と `end_at` が必要です。通常はISO 8601の日時、`all_day` が有効なら `YYYY-MM-DD` を使い、終了日は範囲に含めません。`color`（`blue`、`green`、`purple`、`orange`、`red`）、`description`、`category`、`task_id`、`repeat_rule`（`none`、`daily`、`weekly`、`monthly`、`yearly`）、`repeat_until`（日付、最終日を含む）も指定できます。
- ノートには `content`（250000文字以内）、`folder`（100文字以内、階層は `/` 区切り）、`tags`（300文字以内）、`task_id`、`pinned` を指定できます。作成時の `version` は1です。ゴミ箱への移動と復元ではノートの版番号を維持し、編集履歴の復元では版番号を増やします。

タスク・予定の `category` は100文字以内で、空文字は未分類です。更新時に `category` を省略すると現在の値を保持します。Kioskでは表示対象のレコードのカテゴリを取得できます。

### プロジェクト、依存関係、繰り返し

- タスク・予定・ノートは任意の `project_id` を持ちます。更新時の省略は既存の所属を維持し、`null` または空文字で解除します。タイマー開始時は、関連タスクの所属またはタスク未所属時に指定した `project_id` をセッションに保存します。
- タスクの `parent_id` は親タスク1件、`predecessor_ids` は先行タスクIDの配列、`checklist` は `{title, completed}` の配列です。先行タスクとチェック項目は各100件まで指定できます。省略した項目を維持し、空配列で解除します。循環する依存関係や、子・先行・チェック項目に未完了が残るタスクの完了は409を返します。
- タスクのレスポンスには `progress`（0〜100の整数）、`subtask_count`、`completed_at`（未完了は `null`）を含みます。サブタスクとチェック項目がある場合は、それぞれの進捗の平均を四捨五入します。サブタスク・チェック項目がないタスクは未完了が0%、完了が100%です。
- 繰り返し設定の `repeat_rule` は `daily`、`weekly`、`monthly` です。月ごとの同じ日を期限にし、その日がない月は月末にします。`repeat_until` は終了日を含みます。各回は独立したタスクで、`series_id`、`occurrence_date`、各回の完了状態・完了日時を持ちます。停止中に過ぎた日は、再開時に飛ばします。
- 工数レポートの `rows` は `{project_id, project_name, planned_minutes, actual_seconds, completed_tasks}` の配列です。未所属行のプロジェクト項目は `null` です。期間は日本時間で月曜始まりの週、または月初始まりの月で、`end_date` を含みません。予定工数は範囲内が期限のタスク（期限なしは作成日）、実績は範囲内に終了した集中セッションの経過時間、完了数は範囲内に完了したタスクで集計します。

### タイマーと通知

- `mode` の省略時は `single`。`kind` は `focus` または `break` で、`minutes` は1〜180分です。`mode: "pomodoro"` は `focus` から始まり、`break_minutes` は1〜60分です。WebとCLIは集中4回で開始します。従来のAPIクライアントは `rounds` に2〜8回を指定できます。分数を省略したポモドーロは共有設定を使います。
- 共有設定は `focus_minutes`、`short_break_minutes`、`long_break_minutes`、`auto_start_break`、`auto_start_focus` です。既定は順に25、5、15、`true`、`false`。集中は1〜180分、両休憩は1〜60分。開始時に設定をサイクルに保存します。`/api/state` は設定の `timer_preferences` と記録済みの `recorded_focus_seconds` を返します。
- `timer.id` はフェーズが切り替わると変わり、`cycle_id` は同じサイクル内で共通です。`cycle_round` と `cycle_rounds` は現在の集中回と総回数です。操作にはレスポンスの `revision` を送り、409の場合は最新の状態を取得します。旧クライアントは `revision` を省略できます。
- `phase` と `next_phase` は `focus`、`short-break`、`long-break`、`single-break` のいずれかです。次がなければ `next_phase` は `null` です。`completed_focus_rounds` は自然に終了した集中の回数、`prior_focus_seconds` は現在のサイクルで履歴に記録済みの集中秒数です。`awaiting_start=1` は開始待ちで、従来の `status` では `paused` として表します。`reset` は同じフェーズを開始待ちで作り直し、`skip` は次へ進めます。途中までの集中時間を保持し、履歴に `finish_reason: "skip"` または `"reset"` を付けます。
- `preferences` のキーは `focus-ended`、`break-ended`、`cycle-ended`。値は真偽値で、省略したキーは保持します。通常配信は全端末設定と端末設定の両方が有効な場合に限ります。テスト通知は端末の `enabled` が有効で現行鍵に対応する場合に送信できます。
- `devices` には登録名、登録日時、有効状態、購読URLのSHA-256、端末設定、配信サービスの最終受理日時 `last_accepted_at` が含まれます。`needs_registration` は通知鍵を変更して再登録が必要な場合に `true` になります。通知APIは管理セッションが必要です。

## エラー

本体は `{"error":"メッセージ"}` です。

| ステータス | 条件 |
| --- | --- |
| 400 | 入力、JSON、端末登録コードが無効 |
| 401 | 認証または端末登録が必要、パスワードが不一致 |
| 403 | 変更リクエストの `X-Workspace` ヘッダーが不正または欠落 |
| 404 | パスや対象が見つからない、対象が要求されたゴミ箱の状態にない |
| 409 | ノートの版やタイマーの競合 |
| 413 | 本文または添付のサイズ上限を超過 |
| 415 | JSON APIの `Content-Type` が不正 |
| 429 | ログイン・端末登録・テスト通知の試行上限を超過 |
| 500 | サーバー側で処理に失敗 |
| 503 | Web Push 未設定時の通知端末登録 |

既存のCLIは従来のAPIパスで接続できます。新旧バイナリの交差接続は [テスト手順](testing.md) を参照してください。[APIのレコード型](../src/shared/models.d.ts) には管理画面とKioskのレスポンス項目を定義しています。
