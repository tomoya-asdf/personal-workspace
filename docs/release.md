# GitHubリリース

## Windows の EXE を取得

**Actions → Verify → Artifacts** の `workspace-windows-x64` を取得します。ローカルでは `./cli/build-windows.ps1` で作成します。

## CLI リリース

npm と Cargo のマニフェスト・ロックファイルでバージョンをそろえ、コミット後にタグを送ります。

```sh
npm run check:version -- vX.Y.Z
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin vX.Y.Z
```

`Draft CLI release` が Windows・Linux x64 の配布物とチェックサムを下書きに添付します。確認後に公開します。[配布前の確認](testing.md#配布前の確認)

全検証は **Actions → Verify → Run workflow** で `full` を選びます。
