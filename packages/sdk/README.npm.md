# @takumi-mr/uge-sdk

Universal Game Engine のゲーム拡張機能を作るための SDK です。ルール（`GameRuleset`）とエンジンの契約、ゲーム画面（盤面・効果音・文言）の契約を収めています。

拡張機能は [Universal Game Engine](https://github.com/takumi-mr/UniversalGameEngine) のホストにアップロードして動かします。拡張機能をビルドするとき、SDK はバンドルに含まれず、実行時にはホストが持つ SDK が使われます。このパッケージは、型と手元での開発・テストに使います。

## インストール

GitHub Packages で配布しています。読むだけでも GitHub のトークン（`read:packages` 権限）が必要です。

`.npmrc`:

```
@takumi-mr:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```bash
npm install @takumi-mr/uge-sdk zod
npm install vue          # 画面を Vue で書くとき
npm install three        # @takumi-mr/uge-sdk/ui/three/BaseThreeUI を使うとき（型は @types/three）
```

vue / vue-i18n / vuetify / three / zod もホストが提供します。バージョンはホストに合わせてください（peerDependencies の範囲）。

## 使えるエントリ

| エントリ                                      | 内容                                                                                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@takumi-mr/uge-sdk`                          | ルールの契約: `GameRuleset` / `GameDefinition` / `Secret` / `requireRng` / 作成時オプションの検証など                              |
| `@takumi-mr/uge-sdk/ui`                       | 画面の契約と Vue 向けの道具: `defineGameExtension` / `vueBoard` / `defineGameBoard` / `useGameSession` / `defineSoundProfile` など |
| `@takumi-mr/uge-sdk/ui/GameUI`                | 拡張機能のエントリ（`index.ts`）用。Vue を実行しないので、サーバーが読み込んでも動く                                               |
| `@takumi-mr/uge-sdk/ui/board` / `ui/vueBoard` | 盤面の契約（フレームワーク非依存の `mount(el, ctx)`）と Vue の盤面の包み方                                                         |
| `@takumi-mr/uge-sdk/ui/three/BaseThreeUI`     | Three.js の盤面の共通基盤                                                                                                          |
| `@takumi-mr/uge-sdk/prediction`               | クライアント側予測 `PredictiveEngine`                                                                                              |
| `@takumi-mr/uge-sdk/helpers/ScenarioEngine`   | 分岐シナリオの評価器                                                                                                               |
| `@takumi-mr/uge-sdk/extension/bundle`         | ビルド済みバンドルの形式（manifest・SDK の互換判定）                                                                               |

これ以外のファイルは import できません（ホストが提供しないため、import するとバンドルがホストで動きません）。

## ゲームの画像

`ui.icon`（アイコン。ホストのゲーム一覧などで `emoji` の代わりに出る）と `ui.background`（ゲーム一覧のカードの背景）は任意です。
`() => import("./assets/icon.png")` のように遅延ロードで書くと、ビルダーがバンドルの中に data URI として入れます（URL の文字列も書けます）。
`uge-ext init` で作ったプロジェクトには、画像の import の型（`src/assets.d.ts`）が入っています。SDK 0.1.1 以降のホストで表示されます。

## ヘルプ

`ui.help`（図解・操作できるチュートリアル・部屋ごとのルール・ヒント）と、`messages` の `tabs` / `glossary` / `tutorials` / `roomRules` / `rejections`（本文は Markdown のサブセット）でヘルプを書けます。
ルールセットの `explainInvalidAction` は、拒否した手の理由をプレイヤーに出します。`uge-ext init` の雛形に一通りの例があり、`uge-ext check` が文言のそろい・参照先・チュートリアルを最後まで遊べるかを確かめます。SDK 0.1.2 以降のホストで表示されます。

## ホストとの互換

拡張機能のバンドルには、ビルドに使った SDK のバージョンが記録されます。ホストが読み込めるのは、ホストの SDK と**メジャーが同じで、ホストの方が新しいか同じ**バンドルだけです（0.x の間はマイナーまで同じである必要があります）。アップロード先のホストより新しい SDK でビルドしないでください。

## ライセンス

MIT
