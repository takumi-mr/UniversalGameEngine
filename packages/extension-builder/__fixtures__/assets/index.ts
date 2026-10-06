// ビルダーのテスト用の拡張機能: 画面（遅延チャンク）が同梱のファイルを `?url&no-inline` で import する。
// バンドルの assets/ にファイルのまま出力され、URL がチャンクからの相対で解決されることを確かめる。
export default [
  {
    type: "assets_fixture",
    version: "1.0.0",
    name: "Assets fixture",
    ruleset: {},
    ui: { model: () => import("./model") },
  },
];
