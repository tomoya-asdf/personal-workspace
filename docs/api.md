# REST API

成功時は表に記載したステータスとJSONを返します。添付のダウンロードはバイナリを返します。管理APIには `ws_session`、Kiosk APIには `ws_kiosk` Cookieを送信します。両方ともログインまたは端末登録時の `Set-Cookie` で発行します。`/health`、ログイン、端末登録はCookieなしで利用できます。変更リクエストには `X-Workspace: 1` を、JSON本文には `Content-Type: application/json` を付けます。

## エンドポイント

| メソッド・パス | リクエストと成功レスポンス |
| --- | --- |
| `GET /health` | 200 `{ok, version}`。DB疎通確認 |
| `POST /api/login` | `{password}` → 200 `{ok:true}`。管理Cookieの有効期間は14日 |
| `POST /api/logout` | 管理セッションを失効 → 200 `{ok:true}` |
| `GET /api/state` | 200 `{tasks, events, notes, timer, history, server_now}`。ゴミ箱のノートを除く |
| `GET /api/watch` | 200 `{tasks, events, timer, history, server_now}`。期限付きの未完了タスク、予定、稼働中タイマー、完了履歴 |
| `GET /api/export` | 200。形式は `personal-workspace/2`。通常一覧のノートとその履歴・添付メタデータを含む |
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
| `POST /api/timer/start` | `{minutes, kind, task_id}` → 200。稼働中のタイマーを返す |
| `POST /api/timer/action` | `{id, action}`。`pause`、`resume`、`stop` → 200。稼働中のタイマー、終了時は `null` |
| `GET /api/devices` | 200。端末一覧 |
| `POST /api/devices` | `{name}` → 201 `{id, code, expires_at}`。コードは10分間有効 |
| `DELETE /api/devices/:id` | 端末登録を失効 → 200 `{ok:true}` |
| `POST /api/kiosk/pair` | `{code}` → 200 `{ok:true}` とKiosk Cookie |
| `GET /api/kiosk/state` | 200 `{device, tasks, events, notes, server_now}`。公開対象のデータを返す |
| `POST /api/kiosk/logout` | 端末登録を失効 → 200 `{ok:true}` |

## レコードの入力

- 共通項目は `title`（必須、200文字以内）と `kiosk`（省略時は非公開）。フラグの有効値は `true` または `1` で、DBからは `0` または `1` を返します。
- タスクには `description`、`status`（`todo`、`doing`、`done`）、`priority`（`low`、`normal`、`high`）、`due_date`（`YYYY-MM-DD`）、`estimate_minutes`（0〜100000）、`category` を指定できます。
- 予定には `start_at` と `end_at` が必要です。通常はISO 8601の日時、`all_day` が有効なら `YYYY-MM-DD` を使い、終了日は範囲に含めません。`color`（`blue`、`green`、`purple`、`orange`、`red`）、`description`、`category`、`task_id`、`repeat_rule`（`none`、`daily`、`weekly`、`monthly`、`yearly`）、`repeat_until`（日付、最終日を含む）も指定できます。
- ノートには `content`（250000文字以内）、`folder`（100文字以内、階層は `/` 区切り）、`tags`（300文字以内）、`task_id`、`pinned` を指定できます。作成時の `version` は1です。ゴミ箱への移動と復元ではノートの版番号を維持し、編集履歴の復元では版番号を増やします。

タスク・予定の `category` は100文字以内で、空文字は未分類です。更新時に `category` を省略すると現在の値を保持します。Kioskでは表示対象のレコードのカテゴリを取得できます。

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
| 429 | ログインまたは端末登録の試行上限を超過 |
| 500 | サーバー側で処理に失敗 |

既存のCLIは従来のAPIパスで接続できます。新旧バイナリの交差接続は [テスト手順](testing.md) を参照してください。[APIのレコード型](../src/shared/models.d.ts) には管理画面とKioskのレスポンス項目を定義しています。
