# Workspace CLI

Personal Workspace サーバーに接続する対話型 CLI です。

## 導入

[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases) から Windows / Linux x64 版と `SHA256SUMS.txt` を取得し、ハッシュを照合して展開します。

| OS | 照合と起動 |
| --- | --- |
| Windows | `Get-FileHash -Algorithm SHA256 <ZIP>` で照合し、`PersonalWorkspace-Ver.<バージョン>.exe` を開く |
| Linux | `sha256sum -c --ignore-missing SHA256SUMS.txt` で照合し、`workspace` を実行 |

Windows で DLL が不足する場合は [Visual C++ 再頒布可能パッケージ x64](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist) を導入します。ソースからは `cargo install --path cli --locked`、Windows の EXE 作成は `./cli/build-windows.ps1` を使います。

## 接続と操作

初回に接続先 URL と `APP_PASSWORD` を入力します。別端末には HTTPS を使います。URL の優先順は `--url <URL>`、保存済み URL、`WORKSPACE_URL`。ログインは任意で7日間保持できます。

矢印キーと Enter またはマウスで操作します。`Tab` は一覧と操作の切替、`q` はメニューに戻るか終了、入力中の `Esc` は取消です。

| コマンド | 用途 |
| --- | --- |
| `workspace --help` | コマンド一覧 |
| `workspace projects [id]` / `workspace effort week` | プロジェクト参照と工数。月集計は `effort month --date YYYY-MM-DD` |
| `workspace view <id>` / `workspace edit <id>` | 既定のブラウザで閲覧、外部エディタで編集。Web の閲覧にはブラウザ側のログインが必要 |
| `workspace timer` | ポモドーロ・単発タイマー。残り時間は自動更新し、進捗と設定は Web と共有 |
| `workspace test-notification` | Windows 通知と端末ベルを確認 |
| `workspace update` | 公開版を確認し配布ページを開く |

「接続先を変更」で URL を変更し、「ログアウト」で保持中のセッションを解除できます。Windows の接続情報は `%LOCALAPPDATA%\PersonalWorkspace` に保存します。

## 社内ネットワーク

OS の信頼済み CA、Windows・macOS の手動プロキシ、`HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY` を参照します。個別指定には以下を使います。

| 環境変数 | 用途 |
| --- | --- |
| `WORKSPACE_PROXY_URL` | 承認済みプロキシの URL |
| `WORKSPACE_PROXY_USER` / `WORKSPACE_PROXY_PASSWORD` | プロキシ Basic 認証。URL と両方の認証情報が必要 |
| `WORKSPACE_CA_BUNDLE` | 追加で信頼する社内 CA の PEM ファイル |
| `WORKSPACE_HTTP_ORIGIN` | Basic 認証を送るサーバーの HTTPS ルート URL |
| `WORKSPACE_HTTP_USER` / `WORKSPACE_HTTP_PASSWORD` | サーバー手前のゲートウェイの Basic 認証 |

HTTP 407 はプロキシ認証、HTTP 401 と認証チャレンジは接続先の認証を確認します。PAC/WPAD や統合認証が必要な場合はネットワーク管理者に確認してください。

## エディタと通知

`WORKSPACE_EDITOR` に `nvim`、`vim`、`emacs`、`code` などを指定します。引数は `WORKSPACE_EDITOR_ARGS`（例 `-nw`、`--wait`）。エディタの省略時は `VISUAL`、`EDITOR` も参照します。保存の失敗や競合時は、表示された一時 Markdown ファイルから編集内容を回収できます。

CLI 使用中はタイマー、期限タスク、5分以内の予定を画面下部と Windows 通知で確認できます。CLI 終了後のタイマー通知は [Web Push](https://github.com/tomoya-asdf/personal-workspace#ホーム画面に追加して通知を受け取る) を登録してください。

ライセンスは配布物の `LICENSE` と `licenses/` を参照してください。
