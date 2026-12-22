# REST API

エンドポイントと入出力は `GET /openapi.json`、Web・CLI 共通の型は[共有モデル](../src/shared/models.d.ts)を参照してください。

## 認証

`POST /api/login` に `{"password":"…"}` を送り、以後は `ws_session` Cookie を使います。Kiosk は `ws_kiosk` を使います。

変更には `X-Workspace: 1`、JSON には `Content-Type: application/json` を指定します。ブラウザからの変更は `APP_ORIGIN` と照合します。

管理セッションは最長14日間、未使用7日間で失効します。ログイン・Kiosk 登録の試行制限は再起動後も有効です。

## データ

- `/api/search?q=…&kind=all` で最大40件を横断検索します。`kind` は `goals`、`projects`、`tasks`、`events`、`notes` で絞れます。ゴミ箱は検索対象外です。
- 更新時に `goal_id`・`project_id`・`category` を省略すると既存値を維持します。空文字で解除でき、ID は `null` でも解除できます。Kiosk は既定で非公開です。
- タスクの完了時に未完了の子・先行タスク・チェック項目があると409になります。繰り返しタスクの月末は末日に補正し、停止中の期日は再開時に飛ばします。
- 終日予定は日付、時刻付き予定は ISO 8601 を使います。終了日は範囲外で、`repeat_until` は最終日を含みます。
- ノートの更新・履歴の復元には現在の `version` が必要です。ゴミ箱の移動・復元で版は変わりません。添付は1ファイル最大5 GB（5,000,000,000バイト）、フォルダ内のファイルは `path` に相対パスを指定できます。強制ダウンロードは `?download=1` です。
- `/api/notes/{id}` および `/api/attachments/{id}` に `/access`（GET）、`/unlock`（POST、`password`）、`/lock`（POST、`password` を新しい文字列・`null`・省略で設定・解除・再ロック）を追加しました。ロック中は423を返します。パスワード保護されたノートは横断検索・MCP・一括JSONエクスポートの対象外です。
- 予定の `reminder_minutes` は0〜10080分、`null` で通知なしです。繰り返し予定は各開始時刻、終日予定は日本時間の午前0時が基準です。
- 工数は日本時間の週・月で集計し、終了日は含みません。予定は期限日（未設定なら作成日）、実績は集中の終了日、完了数はタスクの完了日で集計します。

## タイマーと Web Push

- API の既定モードは `single` です。`pomodoro` は既定4回で、`rounds` に2〜8を指定できます。関連タスクの所属を優先します。
- 時間と自動開始の設定はサイクル開始時に固定します。操作は `start`、`pause`、`resume`、`stop`、`skip`、`reset`。リセットは開始待ちに戻します。409 では状態を再取得してください。
- `id` はフェーズ単位、`cycle_id` はサイクル共通です。`awaiting_start=1` は開始待ち、状態が `null` なら終了です。
- 通知種別は `focus-ended`、`break-ended`、`cycle-ended`、`calendar-reminder`。全体・端末の両方で有効な種別を配信します。明示的なログアウトはそのブラウザの購読も解除します。テスト通知は端末ごとに30秒間隔です。

エラー本体は `{"error":"メッセージ"}` です。ステータスは OpenAPI を参照してください。
