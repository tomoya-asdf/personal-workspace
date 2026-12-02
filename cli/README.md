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

## プロジェクト管理

サーバー v0.2.4 以降では、メニューの「プロジェクト」から新規作成・編集・削除、関連タスク・予定・ノート・作業履歴の確認、集中タイマーの開始、週・月単位の工数集計ができます。タスク・予定・ノートの編集画面で所属を設定できます。

```sh
workspace projects
workspace projects <id>
workspace effort week
workspace effort month --date 2026-12-01
```

## 社内ネットワークから接続

CLIは `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`、`NO_PROXY` と、Windows・macOSの手動プロキシ設定を参照します。OSの信頼済みCAを利用し、追加の社内CAが必要な場合は、ネットワーク管理者が配布したPEMファイルを指定できます。プロキシを明示する場合は、次の環境変数を設定します。

| 環境変数 | 用途 |
| --- | --- |
| `WORKSPACE_PROXY_URL` | 承認済みプロキシのURL。例 `http://proxy.example.com:8080`。認証情報は下の変数に設定 |
| `WORKSPACE_PROXY_USER` / `WORKSPACE_PROXY_PASSWORD` | プロキシのBasic認証。両方と `WORKSPACE_PROXY_URL` が必要 |
| `WORKSPACE_CA_BUNDLE` | 追加で信頼する社内CAのPEMファイルのパス |
| `WORKSPACE_HTTP_ORIGIN` | Basic認証を送る接続先のHTTPSルートURL。例 `https://workspace.example.com` |
| `WORKSPACE_HTTP_USER` / `WORKSPACE_HTTP_PASSWORD` | Workspaceサーバー手前のHTTPSゲートウェイが要求するBasic認証。Workspaceのログインとは別 |

PowerShellの例です。プロキシ認証が必要なら、管理者から指定された認証情報をCLIのプロセス環境に設定します。

```powershell
$env:WORKSPACE_PROXY_URL = 'http://proxy.example.com:8080'
$env:WORKSPACE_CA_BUNDLE = 'C:\Certificates\company-ca.pem'
workspace --url https://workspace.example.com projects
```

社内CAがOSの信頼済みストアに入っていれば `WORKSPACE_CA_BUNDLE` の指定は不要です。HTTP 407はプロキシ認証、HTTP 401と認証チャレンジは接続先のHTTP認証、ログイン先へのリダイレクトは認証ゲートウェイを確認してください。PAC/WPADやブラウザーの統合認証が必須の場合は、CLIに利用できる接続方式をネットワーク管理者に確認してください。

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

`workspace timer` からポモドーロと単発の集中・休憩を開始できます。集中4回で1サイクルです。「ポモドーロ設定」で集中・短休憩・長休憩の分数と自動開始を設定でき、進捗と設定は Web と共有されます。

CLIメニューにログインすると、集中・休憩終了、ポモドーロ完了、期限到来タスク、5分以内の予定を自動で監視します。通知は画面下部に表示し、Windowsではデスクトップにも表示します。Windowsの通知は `workspace test-notification` で確認できます。CLIを閉じた状態のタイマー通知には、設定画面で [Web Push](../README.md#ホーム画面に追加して通知を受け取る) を登録します。

独自実装は同梱の `LICENSE`、依存ライブラリとRustランタイムは `licenses/` を参照してください。
