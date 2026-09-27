# @takumi-mr/uge-extension-builder

Universal Game Engine のゲーム拡張機能を作る・ビルドする・確かめるためのコマンド `uge-ext` です。SDK は [`@takumi-mr/uge-sdk`](https://github.com/takumi-mr/UniversalGameEngine/tree/main/packages/sdk) を使います。

## 必要なもの

- Node.js 20.19 以上
- GitHub Packages を読むトークン（`read:packages` 権限）。`.npmrc` に次のように書きます（`uge-ext init` が作るプロジェクトには入っています）。

  ```
  @takumi-mr:registry=https://npm.pkg.github.com
  //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
  ```

## 使い方

```bash
# 雛形（石取り）からプロジェクトを作る
npx @takumi-mr/uge-extension-builder init my-game --type my_game
cd my-game
npm install

npm run typecheck   # vue-tsc
npm run check       # uge-ext check .  … ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる
npm run build       # uge-ext build . --pack  … dist/ と、管理画面からアップロードする .ugex を作る
```

| コマンド                                                          | 内容                                                                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `uge-ext init <dir> [--name <package-name>] [--type <game_type>]` | 雛形からプロジェクトを作る                                                                                                                                   |
| `uge-ext build <dir> [--out <dir>] [--pack [<file.ugex>]]`        | バンドル（ブラウザ向け・サーバー向け・manifest.json）を作る。`--pack` で `.ugex` も作る                                                                      |
| `uge-ext check <dir> [--out <dir>]`                               | ビルドして適合性テスト（例外なく進むか・決定論・`Math.random` を使わない・合法手が `actionSchema` を通る・マスクできる）を走らせる。通らなければ終了コード 1 |
| `uge-ext pack <bundle-dir> [--out <file.ugex>]`                   | ビルド済みのバンドルを `.ugex` にする                                                                                                                        |

できた `.ugex` は、ホストの管理者が管理画面（`/admin/extensions`）からアップロードします。同じ拡張機能を更新するときは `package.json` の `version` を上げてください。

## 決まりごと

- エントリ（`package.json` の `main`）のトップレベルで Vue を import しない（サーバーも読みます）。盤面は `vueBoard(() => import("./Board.vue"))` で遅延ロードにします。
- SDK は `@takumi-mr/uge-sdk` の公開エントリだけを import できます。SDK・vue・vue-i18n・vuetify・three・zod はバンドルに含めず、ホストのものが使われます。それ以外のライブラリはバンドルに含まれます。
- バンドルには、プロジェクトに入っている `@takumi-mr/uge-sdk` の版が記録されます。ホストより新しい SDK でビルドしたものはホストで読めません。
- `uge-ext check` はこのビルダーに同梱したエンジンで確かめます。ビルダーと SDK は同じ系列（`~0.1`）をそろえてください。

## ライセンス

MIT
