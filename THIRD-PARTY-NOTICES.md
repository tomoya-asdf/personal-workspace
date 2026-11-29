# 第三者ライセンス

Personal Workspaceの独自実装はMITです。第三者コンポーネントにはそれぞれのライセンスが適用されます。

## 確認した依存・素材の範囲

| 区分 | 宣言されているライセンスと配布対応 |
| --- | --- |
| Webの直接依存 | [node-postgres](https://github.com/brianc/node-postgres)、[Toast UI Editor](https://github.com/nhn/tui.editor)、[markdown-it](https://github.com/markdown-it/markdown-it)、[KaTeX](https://github.com/KaTeX/KaTeX)、[Mermaid](https://github.com/mermaid-js/mermaid) はMITを宣言 |
| DOMPurify | [Apache-2.0またはMPL-2.0](https://github.com/cure53/DOMPurify) のうちApache-2.0を選択 |
| 数式フォント | [KaTeXフォントの上流](https://github.com/KaTeX/katex-fonts/blob/master/LICENSE) はMITを提示。配布対象のフォントの由来と同梱文書は実ビルドで確認 |
| CLIの主な直接依存 | anyhow、chrono、clap、dialoguer、reqwest、serde_json、shell-words、tempfileはMITを選択できる宣言を確認対象とする。tauri-winrt-notificationを含む最終選択と全文はCargoの生成物で確認 |
| リポジトリ内の素材 | `public/icon.svg` はプロジェクト同梱の図形で、外部由来の表示は見つかっていない。権利者による由来の確認は未実施。写真・画像のまとまった素材、外部配信フォントは確認されていない |

npmの実際の採用品目は `node scripts/npm-notices.mjs dist/licenses/npm` がロック全体を目録化し、実行時依存のライセンス、著作権表示、NOTICE等をパッケージから収集します。バンドルのライセンスコメントは `editor.js.LEGAL.txt` 等に出力します。CLI配布の `licenses/rust.html` はCargoの対象ターゲットの直接・間接依存の選択結果と全文を含みます。複数の選択肢からはMITを優先し、ANDは全条件を維持します。たとえば `ring` のOpenSSL・ISC等、ルート証明書データ、Rust標準ライブラリは各文書を保存します。調査した `pg-types@2.2.0` では同梱READMEにMIT全文と著作権表示があり、これを収集します。

間接依存の `argparse@2.0.1` は [Python-2.0の全文](https://github.com/nodeca/argparse/blob/2.0.1/LICENSE) を同梱します。`khroma@2.1.0` はメタデータにライセンス欄がなく、同梱の [MITライセンス](https://github.com/fabiospampinato/khroma/blob/master/license) の全文を確認して収集します。

`@toast-ui/editor@3.2.2` の npm パッケージにはライセンスファイルがないため、[同じタグのMITライセンス](https://github.com/nhn/tui.editor/blob/editor%403.2.2/LICENSE) を `licenses/toast-ui-editor-3.2.2.txt` に保存し、配布時に同梱します。

## 未確認事項とイメージ配布

初回ロックの確定後に、生成した目録・全文・バンドル素材を確認してください。依存の宣言や文書が不足していれば、上流の対応バージョンから原文を取得し、確認できない場合は配布前に解消します。WindowsのVisual C++再頒布パッケージは同梱せずMicrosoftから入手します。

ComposeではNode.js/DebianのベースとPostgreSQL/Alpineの公式イメージを利用します。アプリイメージにnpmの通知を格納します。イメージの外部再配布を行う場合は、各レイヤのSBOM、`/usr/share/doc` 等のライセンス、OSパッケージのソース提供条件、Node.jsの第三者通知、PostgreSQLイメージを個別に確認してください。ベースのライセンス確認とソース提供の準備は今回未検証です。
