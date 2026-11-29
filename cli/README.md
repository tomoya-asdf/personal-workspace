# Workspace CLI

Personal WorkspaceのWebサーバーに接続する対話型CLIです。

## インストール

[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases) から `workspace-<タグ>-windows-x64.zip` または `workspace-<タグ>-linux-x64.tar.gz` と `SHA256SUMS.txt` を取得します。PowerShellでは `Get-FileHash -Algorithm SHA256 <ZIP>` を実行して該当行と照合します。Linuxでは `sha256sum -c --ignore-missing SHA256SUMS.txt` を使えます。展開した `workspace.exe` または `workspace` を実行してください。Windowsの発行対象はx64です。Linux x64はUbuntu 22.04のGNUターゲットでビルドします。WindowsとLinuxのARM64は対応環境の検証待ちです。

WindowsのMSVC版で `VCRUNTIME140.dll` などが見つからない場合は、[Microsoft Visual C++ v14再頒布可能パッケージ x64](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist) を導入してください。配布物のWindowsクリーン環境での動作確認は [テスト手順](https://github.com/tomoya-asdf/personal-workspace/blob/main/docs/testing.md) を参照してください。

ソースから導入する場合は、リポジトリのルートで `cargo install --path cli --locked` を実行します。

## 操作

`workspace --url http://127.0.0.1:8080` を実行し、プロンプトで `APP_PASSWORD` を入力します。URLは `WORKSPACE_URL` でも指定できます。別端末のサーバーにはHTTPSで接続してください。

矢印キーで選択しEnterで確定します。メニューからタスク、予定、ノート、ポモドーロ、通知、JSON出力、Kiosk登録コードを操作できます。操作可能なサブコマンドは `workspace --help` で確認できます。例として `workspace tasks` はタスク一覧、`workspace edit <id>` はノート編集です。

## 外部エディタ

| エディタ | `WORKSPACE_EDITOR` | `WORKSPACE_EDITOR_ARGS` |
| --- | --- | --- |
| Vim | `vim` | |
| Neovim | `nvim` | |
| Emacs | `emacs` | `-nw` |
| VS Code | `code` またはWindowsの `Code.exe` の絶対パス | `--wait` |

PowerShellでは `$env:WORKSPACE_EDITOR = 'nvim'` のように指定します。`VISUAL`、`EDITOR` も優先順に参照します。保存が競合した場合や通信に失敗した場合は、表示された一時Markdownファイルから内容を回収できます。

## 通知

Windowsでは `workspace test-notification` で通知を表示できるか確認します。`workspace watch` でポモドーロ完了、期限到来タスク、5分以内の予定を監視します。Ctrl+Cで終了します。同じ監視プロセス内で重複を抑止するため、常駐は1プロセスを目安にしてください。

独自実装は同梱の `LICENSE`、依存ライブラリとRustランタイムは `THIRD-PARTY-NOTICES.md` と `licenses/` を参照してください。
