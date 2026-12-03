# REST API

OpenAPI 3.1 仕様は起動中の `GET /openapi.json` で取得できます。応答の型は [共有モデル](../src/shared/models.d.ts) も参照してください。

管理 API は `ws_session`、Kiosk API は `ws_kiosk` Cookie を使います。変更リクエストには `X-Workspace: 1` を付けます。ブラウザの更新は `APP_ORIGIN` と照合します。管理セッションは最長14日間で、7日間使わないと失効します。ログインと端末登録の試行制限は再起動後も有効です。

## 認証とデータ

| メソッド・パス | 用途 |
| --- | --- |
| `GET /health` | DB 疎通とバージョン。認証不要 |
| `POST /api/login` / `POST /api/logout` | `{password}` で14日間の管理 Cookie を発行。ログアウト時は任意の `push_endpoint` の登録も削除 |
| `GET /api/state` / `GET /api/watch` / `GET /api/export` | 通常データ、CLI 監視用データ、JSON 出力（`personal-workspace/2`）。ゴミ箱は除外 |
| `GET /api/search?q=…&kind=all` | タイトル・本文・分類を横断検索。種類は `tasks`、`events`、`notes`、`projects` でも指定可。最大40件。ゴミ箱は除外 |
| `POST /api/{tasks,events,notes}` / `PUT /api/{tasks,events,notes}/:id` | 作成は201 `{id}`。更新は200 `{ok:true}`、ノートは現在の `version` が必要 |
| `DELETE /api/{tasks,events,notes}/:id` | タスク・予定は削除、ノートはゴミ箱へ移動 |
| `GET /api/notes/trash` / `POST /api/notes/:id/restore` / `DELETE /api/notes/:id/trash` | ゴミ箱一覧、復元、完全削除 |
| `GET /api/notes/:id/revisions` / `POST /api/notes/:id/revisions/:version` | 履歴一覧と復元。復元には現在版の `{version}` が必要 |
| `GET /api/notes/:id/attachments` / `POST /api/notes/:id/attachments?filename=…` | 添付一覧、最大10 MiB のバイナリ登録。登録は201 `{id, filename, mime, size_bytes, url}` |
| `GET /api/attachments/:id` / `DELETE /api/notes/:id/attachments/:attachmentId` | 添付の取得と削除。強制ダウンロードは `?download=1` |
| `GET /api/devices` / `POST /api/devices` / `DELETE /api/devices/:id` | Kiosk 一覧、`{name}` で登録コード発行、失効。コードは10分間有効 |
| `POST /api/kiosk/pair` / `GET /api/kiosk/state` / `POST /api/kiosk/logout` | `{code}` で登録、公開データ取得、失効 |
| `GET /api/projects` / `POST /api/projects` / `PUT /api/projects/:id` / `DELETE /api/projects/:id` | プロジェクト管理。名前100文字、説明5000文字。削除で関連レコードの所属を解除 |
| `GET /api/task-series` / `POST /api/task-series` / `PUT /api/task-series/:id` | 繰り返し一覧・作成・停止再開。作成時は `title, first_due_date, repeat_rule`、更新は `{enabled}` |
| `GET /api/effort?period=week&date=YYYY-MM-DD` | `{start_date, end_date, rows}`。週または月を日本時間で集計。終了日は含まず、日付の既定は当日 |

- **共通** — `title` は必須で200文字以内。`kiosk` は既定で非公開。フラグは入力が `true` または `1`、出力が `0` または `1`。`project_id` と `category` は更新時の省略で維持されます。所属は `null` または空文字で解除し、カテゴリは空文字で未分類です。
- **タスク** — `status` は `todo`・`doing`・`done`、優先度は `low`・`normal`・`high`。見積は `estimate_minutes`（0〜100000）。先行タスクIDとチェック項目は各100件まで。未完了の子・先行タスクやチェック項目がある場合は完了時に409。進捗は子とチェック項目から算出します。
- **予定** — `start_at` と `end_at` は必須。`all_day` は日付、それ以外は ISO 8601。終日予定の終了日は範囲外です。繰り返しは `none`・`daily`・`weekly`・`monthly`・`yearly`。`repeat_until` は最終日を含みます。
- **ノート** — `content` は250000文字、`folder` は100文字、`tags` は300文字まで。フォルダは `/` 区切り。版は1から始まり、履歴の復元で増えます。ゴミ箱への移動・復元で版は維持されます。
- **繰り返しタスク** — 毎日・毎週・毎月。月末に存在しない日は末日を使い、停止中に過ぎた日は再開時に飛ばします。
- **工数** — 行は `{project_id, project_name, planned_minutes, actual_seconds, completed_tasks}`。予定は期限日（なければ作成日）、実績は集中の終了日、完了件数はタスクの完了日で集計します。未所属のプロジェクト項目は `null` です。

## タイマーと Web Push

| メソッド・パス | 入力と応答 |
| --- | --- |
| `POST /api/timer/start` | `{mode?, minutes?, kind?, task_id?, project_id?, break_minutes?, rounds?}` → フェーズ |
| `POST /api/timer/action` | `{id, action, revision?}` → 次の状態。終了は `null` |
| `GET /api/timer/preferences` / `PUT /api/timer/preferences` | 共有設定の取得・部分更新 |
| `GET /api/timer/completions` | 過去20秒間の完了フェーズと `server_now`。終了音の同期用 |
| `GET /api/notifications` / `PUT /api/notifications` | `{public_key, preferences, devices}` の取得、`{preferences}` の更新。無効時の公開鍵は `null` |
| `POST /api/notifications/devices` | `{name, public_key, subscription}` → `{id}`。購読は `PushSubscription.toJSON()`。同じURLは更新 |
| `PUT /api/notifications/devices/:id` / `DELETE /api/notifications/devices/:id` | `{name?, enabled?, preferences?}` の更新、端末とキューの削除 |
| `POST /api/notifications/devices/:id/test` | 有効端末への送信を予約。202 `{queued:true}`。同一端末は30秒間隔 |

- `mode` の既定は `single`（`focus` または `break`）。`pomodoro` は集中4回が既定で、旧クライアントは `rounds` に2〜8を指定できます。`minutes` は1〜180分、`break_minutes` は1〜60分。関連タスクの所属を優先し、未所属なら指定プロジェクトを使います。
- タイマー設定は `focus_minutes`（1〜180、既定25）、`short_break_minutes`・`long_break_minutes`（1〜60、既定5・15）、`auto_start_break`・`auto_start_focus`（既定オン・オフ）。サイクル開始時に固定します。
- 操作は `start`、`pause`、`resume`、`stop`、`skip`、`reset`。ID はフェーズ単位、`cycle_id` はサイクル共通。開始待ちは `awaiting_start=1` です。409の場合は状態を読み直します。
- `phase` と `next_phase` は集中・短休憩・長休憩・単発休憩を示します。次がなければ `null`。完了回数は `completed_focus_rounds`、記録済み集中秒は `prior_focus_seconds`（サイクル内）と `recorded_focus_seconds`（全体）です。
- 通知種別は `focus-ended`、`break-ended`、`cycle-ended`。全体・端末の両方が有効な場合に配信します。端末一覧は購読URLや鍵を含まず、再登録が必要な端末には `needs_registration` を返します。

エラー本体は `{"error":"メッセージ"}` です。400 は入力不正、401 は未認証、403 は変更ヘッダー不正、404 は対象なし、409 は競合、413 はサイズ超過、415 は形式不正、429 は試行上限、500 は処理失敗、503 は Web Push 未設定です。
