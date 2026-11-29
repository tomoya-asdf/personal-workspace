# GitHubリリース

## 初回の準備

1. `git status --ignored`、`git ls-files`、`git diff --cached` と既存履歴を確認します。認証情報と実データを取り除いてからコミットしてください。登録先は既存の [personal-workspace](https://github.com/tomoya-asdf/personal-workspace) です。
2. `git remote -v` と `git ls-remote --heads --tags origin` を確認します。originがなければ `git remote add origin https://github.com/tomoya-asdf/personal-workspace.git`。既存の履歴がある場合はfetchして差分を確認し、通常のマージまたはPRを使います。
3. `git push -u origin main` で初回送信します。既存プロジェクトではmainを維持し、以降は作業ブランチ、PR、CIに合格してからマージします。
4. 初回のロックファイルが未生成の場合は `npm install --package-lock-only --ignore-scripts`、`cargo generate-lockfile --manifest-path cli/Cargo.toml` と `cargo fmt --all --manifest-path cli/Cargo.toml` を実行します。ネット接続のあるGitHub Actionsでは「Generate release preparation files」から生成元のコミットに対応するファイルを取得できます。ロックファイルと整形済みRustをコミットし、Verifyの成功を確認してください。
5. GitHubの設定で非公開の脆弱性報告と、必要な場合はmainの保護を有効にします。過去のコミットや生成物も確認してからPublicへ変更します。

## WindowsのEXEを取得

mainへのPush後、GitHubの **Actions → Verify → 対象の実行 → Artifacts** から `workspace-windows-x64` をダウンロードします。Windowsのビルドと起動確認が通れば、WebやComposeの結果を待たずに成果物が作られます。ZIPには `PersonalWorkspace-Ver.0.2.2.exe` の形式でEXEが入ります。同じファイルはWindows上で `./cli/build-windows.ps1` を実行して作れます。

通常のPushとPRでは、WebのビルドとSQLiteテスト、CLIのビルドと起動確認を実行します。ブラウザ、PostgreSQL、Compose、依存監査まで確認する場合は、**Actions → Verify → Run workflow** で `full` を有効にします。

## タグからDraftを作成

```sh
npm run check:version -- v0.2.2
git tag -a v0.2.2 -m "Release v0.2.2"
git push origin v0.2.2
```

バージョンはSemVerで管理します。Web表示と `/health` はnpmのバージョン、CLIはCargoのバージョンを参照します。タグ、両方のマニフェストとロックファイル、READMEとCHANGELOGを揃えます。

タグではRustのビルド・テスト、起動、依存監査、ライセンスとバージョンを確認します。Windows x64とLinux x64のビルド成果物にライセンス文書、SHA-256、CHANGELOGの該当節を添えてDraftを作成します。Draftを展開して文書・ハッシュ・実機スモークを確認した後、GitHub画面で公開します。ARM64は検証待ちです。

WebのCycloneDX SBOMは `full` を有効にした実行の成果物に生成します。CLIの標準形式SBOMとArtifact Attestationsは今後の対象です。
