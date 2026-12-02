# GitHubリリース

## Windows の EXE を取得

main の push 後に **Actions → Verify → Artifacts** から `workspace-windows-x64` を取得します。中身は `PersonalWorkspace-Ver.<バージョン>.exe` です。ローカルでは `./cli/build-windows.ps1` でビルドできます。

## CLI リリース

1. npm と Cargo のマニフェスト・ロックファイルに同じ SemVer を設定してコミットします。
2. 以下の `vX.Y.Z` を対象バージョンに置き換え、タグを送信します。

```sh
npm run check:version -- vX.Y.Z
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin vX.Y.Z
```

`Draft CLI release` が Windows / Linux x64 の配布物、ライセンス、`SHA256SUMS.txt` を下書きに添付します。[配布前の確認](testing.md#配布前の確認) を済ませてから GitHub で公開します。

ブラウザ・PostgreSQL・Compose・依存監査と Web SBOM は **Actions → Verify → Run workflow** で `full` を有効にします。
