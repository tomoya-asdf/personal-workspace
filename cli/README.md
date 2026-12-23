# Workspace CLI

## 導入

配布物を `SHA256SUMS.txt` で照合して展開します。[GitHub Releases](https://github.com/tomoya-asdf/personal-workspace/releases)

| OS | 照合と起動 |
| --- | --- |
| Windows x64 | `Get-FileHash -Algorithm SHA256 <ZIP>` で照合し、`PersonalWorkspace-Ver.<バージョン>.exe` を実行 |
| Linux x64 | `sha256sum -c --ignore-missing SHA256SUMS.txt` で照合し、`workspace` を実行 |

ソースからの導入は `cargo install --path cli --locked`。Windows で DLL が不足する場合は Visual C++ x64 を導入します。[再頒布パッケージ](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist)

## 接続と操作

初回は接続先と `APP_PASSWORD` を入力します。別端末からは HTTPS を使います。接続先は `--url`、保存済み URL、`WORKSPACE_URL` の順です。ログインは最大7日間保持できます。

矢印キーと Enter、またはマウスで操作します。`Tab` で切替、`q` で戻る・終了、`Esc` で取消。

| コマンド | 用途 |
| --- | --- |
| `workspace goals [id]` | 目標の一覧・詳細 |
| `workspace projects [id]` / `workspace effort week` | プロジェクト・工数。月別は `effort month --date YYYY-MM-DD` |
| `workspace view <id>` / `workspace edit <id>` | ノートの Web 閲覧専用表示・外部エディタでの編集 |
| `workspace timer` | Web と同期するポモドーロ・単発タイマー |
| `workspace test-notification` / `workspace update` | 通知テスト、公開版の確認 |

メニューの「目標」から目標の作成・編集と関連プロジェクトへの移動ができます。接続先の変更とログアウトもメニューで行います。全コマンドは `workspace --help`。

ノートの添付は0.4.0以降のサーバーと同じチャンクAPIを使い、5 GBまでのファイルを分割送信します。通信失敗時は同じチャンクを最大3回再送します。CLI終了後の途中再開には対応していません。[添付アップロード](https://github.com/tomoya-asdf/personal-workspace/blob/main/docs/attachment-uploads.md)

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

CLI はタイマー・期限タスク・5分以内の予定を画面下部と Windows 通知に表示します。終了後もタイマー通知を受けるには Web Push に端末を登録します。[Web Push の設定](https://github.com/tomoya-asdf/personal-workspace#ホーム画面に追加して通知を受け取る)

タイマー音は、接続先の Web 版「設定」→「タイマーの音」で選びます。開始、集中・休憩の終了、毎秒のチック音に対応し、「高音チック」も選べます。Linux での再生には `paplay`、`pw-play`、`aplay` のいずれかと、利用可能な音声出力が必要です。

ライセンスは配布物の `LICENSE` と `licenses/` を参照してください。
