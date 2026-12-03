# Workspace CLI

## 導入

配布物と `SHA256SUMS.txt` を取得し、照合して展開します。[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases)

| OS | 照合と起動 |
| --- | --- |
| Windows x64 | `Get-FileHash -Algorithm SHA256 <ZIP>` で照合し、`PersonalWorkspace-Ver.<バージョン>.exe` を実行 |
| Linux x64 | `sha256sum -c --ignore-missing SHA256SUMS.txt` で照合し、`workspace` を実行 |

ソースからは `cargo install --path cli --locked`。Windows で DLL が不足する場合は再頒布パッケージを導入します。[Visual C++ x64](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist)

## 接続と操作

初回は接続先と `APP_PASSWORD` を入力します。別端末からは HTTPS を使います。接続先の優先順は `--url`、保存済み URL、`WORKSPACE_URL`。ログインは最大7日間保持できます。

矢印キーと Enter、またはマウスで操作します。`Tab` で切替、`q` で戻る・終了、`Esc` で入力取消。

| コマンド | 用途 |
| --- | --- |
| `workspace projects [id]` / `workspace effort week` | プロジェクト・工数。月別は `effort month --date YYYY-MM-DD` |
| `workspace view <id>` / `workspace edit <id>` | ブラウザで閲覧、外部エディタで編集 |
| `workspace timer` | Web と同期するポモドーロ・単発タイマー |
| `workspace test-notification` / `workspace update` | 通知テスト、公開版の確認 |

全コマンドは `workspace --help`。接続先の変更とログアウトはメニューから行えます。

## 社内ネットワーク

OS の CA、Windows・macOS の手動プロキシ、`HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY` に対応します。

| 環境変数 | 用途 |
| --- | --- |
| `WORKSPACE_PROXY_URL`、`WORKSPACE_PROXY_USER`、`WORKSPACE_PROXY_PASSWORD` | プロキシ URL と Basic 認証 |
| `WORKSPACE_CA_BUNDLE` | 社内 CA の PEM ファイル |
| `WORKSPACE_HTTP_ORIGIN`、`WORKSPACE_HTTP_USER`、`WORKSPACE_HTTP_PASSWORD` | ゲートウェイの HTTPS オリジンと Basic 認証 |

407 はプロキシ認証、401 は接続先の認証を確認します。

## エディタと通知

`WORKSPACE_EDITOR` と `WORKSPACE_EDITOR_ARGS` でエディタと引数を指定します。省略時は `VISUAL`、`EDITOR` も参照します。保存に失敗したら表示された一時ファイルから回収できます。

CLI 実行中はタイマー・期限タスク・5分以内の予定を画面下部と Windows 通知で確認できます。CLI 終了後のタイマー通知には端末登録が必要です。[Web Push](https://github.com/tomoya-asdf/personal-workspace#ホーム画面に追加して通知を受け取る)

ライセンスは配布物の `LICENSE` と `licenses/` を参照してください。
