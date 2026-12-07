# MCP Server

Personal Workspace 0.3.0 では公式 TypeScript MCP SDK v2.4.0 で Streamable HTTP の `/mcp` を提供します。MCP `2026-07-28` と旧クライアント向けの初期化互換モードを使用します。SQLite / PostgreSQL 上では既存アプリと同じデータを扱います。MCP 固有の設定、認証情報とログをマイグレーション9で追加します。 [TypeScript SDK 公式](https://ts.sdk.modelcontextprotocol.io/v2/)

1. 管理画面の **設定 → MCP 設定を開く** から MCP を有効にします。初期設定は無効で、削除・ノートのゴミ箱移動も無効です。
2. 用途ごとにツールを許可し、MCP 用の Bearer トークンを発行します。読み取り専用の発行では、初期状態で選択される読み取りツールを必要なものに絞ります。
3. 管理画面で URL と Codex 設定例をコピーできます。クライアントは Bearer ヘッダーを付けます。MCPHub を使う場合は `docker compose -f compose.yaml -f compose.mcp.yaml …` を使い、`http://personal-workspace-mcp:8080/mcp` と上流専用トークンを登録します。

```toml
[mcp_servers.personal_workspace]
url = "http://127.0.0.1:8080/mcp"
bearer_token_env_var = "PERSONAL_WORKSPACE_MCP_TOKEN"
```

直接接続は Bearer 方式です。OAuth を要求するクライアントには Gateway の OAuth を利用します。管理セッションや Kiosk 認証は MCP 認証と別です。紛失・漏えい時は管理画面で失効し、新しく発行します。

| ツール（すべて `workspace_` 接頭辞） | 権限 | 入出力 |
| --- | --- | --- |
| `list_tasks` | read | ステータス・優先度・期限・親・プロジェクトで検索。期限の上限日を含みません |
| `get_task` | read | ID で詳細、子タスク、チェック項目と先行タスクを取得 |
| `create_task` / `update_task` / `delete_task` | create / update / delete | 新規はクライアント側の UUID、更新と削除は直前に読んだ `updated_at` |
| `complete_task` | update | 現在の `updated_at` と ID。既存の完了条件を使用 |
| `list_events` / `get_event` | read | JST の開始日と終了日（終了日は含まない）または ID。繰り返し予定を既存の規則で展開 |
| `free_slots` | read | JST の日付・時間帯と最短分数。終日予定のある日は空きなし |
| `create_event` / `update_event` / `delete_event` | create / update / delete | 予定を登録・更新・削除。終日予定の終了日は含まれません |
| `list_notes` / `get_note` / `list_note_folders` | read | 一覧は本文を省略。詳細は元の Markdown を返します |
| `create_note` / `update_note` / `delete_note` | create / update / delete | 更新で `version` と `updated_at` を確認。削除は既存のゴミ箱へ移動 |
| `list_projects` / `list_goals` | read | プロジェクト・目標一覧。関連タスクは `list_tasks` で検索 |
| `goal_progress` | read | 目標と関連するプロジェクトのタスク件数を状態ごとに取得 |
| `create_project` / `update_project` / `create_goal` / `update_goal` | create / update | 既存の関連先チェックで登録・更新 |
| `search` | read | 作業領域を横断検索し、抜粋を返します |
| `focus_history` / `effort_report` | read | UTC の時間範囲ごとの集中・休憩履歴、週・月単位の計画・実績集計 |

ページングの引数は `limit` と `offset` です。レスポンスの `structuredContent.data.nextOffset` が `null` になるまで取得できます。書き込み時の `record` は編集可能項目を保持した全体を送ります。予定・タスクの本文、ノートの Markdown、検索の抜粋は信頼できないデータとして扱います。フォルダはノートのパスとして保持する既存仕様を使います。ノートを別フォルダへ移す場合は `update_note` でパスを更新します。

トークンの原文は発行時だけ返し、DB にはハッシュを保存します。呼び出しの入力・出力・本文は MCP ログに保存しません。管理画面に結果と直近50件を表示します。リクエストは同時4、1分60、要求1 MiB、結果 JSON 512 KiB、期限15秒です。DB ドライバーが実行中のクエリを即時に中断できない場合は、処理が戻った時点でキャンセルを確認します。更新中のタイムアウトやキャンセル時には、再試行の前に結果を読み直してください。

`npm ci` 後に `npm test` で SQLite と MCP の検証を実行します。PostgreSQL 回帰は [既存のテスト手順](testing.md) を使います。
