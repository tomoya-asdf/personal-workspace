# REST API

管理Cookieは `ws_session`、Kioskは `ws_kiosk`。変更リクエストに `X-Workspace: 1` と、JSON本文がある場合は `Content-Type: application/json` を付けます。エラーは `{ "error": "…" }`。楽観ロックの競合は409、認証失効は401、試行上限は429です。

| メソッド・パス | 概要 |
| --- | --- |
| `GET /health` | DB疎通と `{ok, version}`。未認証で利用可能 |
| `POST /api/login`, `POST /api/logout` | 管理ログイン `{password}` / セッション失効 |
| `GET /api/state`, `GET /api/watch` | 管理データ / 通知監視向けデータ |
| `GET /api/export` | JSON出力 `personal-workspace/2` |
| `POST /api/{tasks,events,notes}` | 作成、201と `{id}` |
| `PUT /api/{tasks,events,notes}/:id`, `DELETE …/:id` | 更新 / 削除。ノート更新に現在の `version` が必要 |
| `GET /api/notes/:id/revisions`, `POST …/revisions/:version` | 履歴一覧 / 復元。本文の `version` は現在版 |
| `GET, POST /api/notes/:id/attachments`, `DELETE …/attachments/:id` | 添付操作。POSTは `?filename=…` と最大10 MiBのバイナリ |
| `GET /api/attachments/:id` | 添付。強制ダウンロード時は `?download=1` |
| `POST /api/timer/start`, `POST /api/timer/action` | 開始 `{minutes, kind, task_id}` / `{id, action}` でpause・resume・stop |
| `GET, POST /api/devices`, `DELETE /api/devices/:id` | 端末一覧、登録コード発行 `{name}`、解除 |
| `POST /api/kiosk/pair`, `GET /api/kiosk/state`, `POST /api/kiosk/logout` | 登録 `{code}`、表示用データ、端末の解除 |

タスク・予定の `category` は100文字以内で、空文字は未分類です。更新時に `category` を省略すると現在の値を保持します。Kioskでは表示対象のレコードのカテゴリを取得できます。

v0.2.0からのAPIパス・主要なリクエストとレスポンスは維持しています。v0.2.1のCLIも従来のパスを利用し、`/health` のバージョン項目を必須にしません。新旧バイナリの交差接続は [テスト手順](testing.md) を参照してください。
