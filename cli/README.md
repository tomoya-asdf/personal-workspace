# Workspace CLI

Personal WorkspaceのWebサーバーに接続する対話型CLIです。

## インストール

[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases) から `workspace-<タグ>-windows-x64.zip` または `workspace-<タグ>-linux-x64.tar.gz` と `SHA256SUMS.txt` を取得します。PowerShellでは `Get-FileHash -Algorithm SHA256 <ZIP>` を実行して該当行と照合します。Linuxでは `sha256sum -c --ignore-missing SHA256SUMS.txt` を使えます。Windowsでは展開した `PersonalWorkspace-Ver.<バージョン>.exe` をダブルクリックします。Linuxでは `workspace` を実行します。Windowsの発行対象はx64です。Linux x64はUbuntu 22.04のGNUターゲットでビルドします。WindowsとLinuxのARM64は対応環境の検証待ちです。

WindowsのMSVC版で `VCRUNTIME140.dll` などが見つからない場合は、[Microsoft Visual C++ v14再頒布可能パッケージ x64](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist) を導入してください。配布物のWindowsクリーン環境での動作確認は [テスト手順](https://github.com/tomoya-asdf/personal-workspace/blob/main/docs/testing.md) を参照してください。

ソースから導入する場合は、リポジトリのルートで `cargo install --path cli --locked` を実行します。Windowsでバージョン付きEXEを作るには `./cli/build-windows.ps1` を実行します。

## 操作

初回は接続先URLと `APP_PASSWORD` を入力します。ログイン後に、URLを次回も使うか、ログインをこの端末で7日間保持するかを選びます。VPSにはブラウザーで開くHTTPS URLを指定します。

メニューはマウス、または矢印キーとEnterで操作できます。カレンダーとタスクの一覧は各画面上部にあります。`Tab` で一覧と操作を切り替え、矢印キーや `Page Up` / `Page Down` で一覧をスクロールできます。操作画面で `q` を押すとメニューに戻り、メニューで `q` を押すと終了します。文字入力中は `Esc` でメニューに戻ります。

「接続先を変更」で別のURLに接続し、「ログアウト」で現在の接続先のログイン保持を解除できます。CLIからURLを指定する場合は `workspace --url <URL>` を使います。省略時は保存済みURL、`WORKSPACE_URL` の順に参照します。

操作可能なサブコマンドは `workspace --help` で確認できます。`workspace tasks` はタスク一覧、`workspace view <id>` はノート閲覧、`workspace edit <id>` はノート編集です。「ノートを閲覧」は、既定のブラウザーでMarkdownを描画したページを開きます。ブラウザーで未ログインの場合は、そのページでログインしてください。ZIPから展開したEXEで使う場合は `./PersonalWorkspace-Ver.<バージョン>.exe --help` のように指定します。

WindowsではノートへのURLを既定のブラウザーで開きます。CLIとは別に、ブラウザー側のログインが必要です。

## 更新

「アップデートを確認」または `workspace update` で、公開済みの最新版を確認してGitHubの配布ページを開けます。ZIPを展開し、新しいEXEを起動します。接続先と有効なログインセッションはWindowsでは `%LOCALAPPDATA%\PersonalWorkspace` に保存されるため、新しいEXEでも利用できます。

## 外部エディタ

| エディタ | `WORKSPACE_EDITOR` | `WORKSPACE_EDITOR_ARGS` |
| --- | --- | --- |
| Vim | `vim` | |
| Neovim | `nvim` | |
| Emacs | `emacs` | `-nw` |
| VS Code | `code` またはWindowsの `Code.exe` の絶対パス | `--wait` |

PowerShellでは `$env:WORKSPACE_EDITOR = 'nvim'` のように指定します。`VISUAL`、`EDITOR` も優先順に参照します。保存が競合した場合や通信に失敗した場合は、表示された一時Markdownファイルから内容を回収できます。

## 通知

CLIメニューにログインすると、ポモドーロ完了、期限到来タスク、5分以内の予定を自動で監視します。通知は画面下部に表示し、Windowsではデスクトップにも表示します。Windowsの通知は `workspace test-notification` で確認できます。

独自実装は同梱の `LICENSE`、依存ライブラリとRustランタイムは `licenses/` を参照してください。
