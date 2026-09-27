# @engine/extension-builder — 拡張機能のビルダー（`uge-ext`）

ゲームの拡張機能（`extensions/<name>/`、SDK の雛形など。`package.json` と `index.ts` のあるパッケージ）を、
ホストが**実行時に読み込めるビルド済みのバンドル**にします。バンドルを置いたサーバーは、再ビルドせずにそのゲームを提供できます。

```bash
bun run ext:build extensions/tictactoe --out installed-extensions/tictactoe
# = bun packages/extension-builder/cli.ts build <拡張機能のディレクトリ> [--out <出力先>]（既定 <拡張機能>/dist）
```

## バンドルの中身

形式と manifest の型は [`@engine/sdk/extension/bundle`](../sdk/extension/bundle.ts) が正です。

```
<out>/
├── manifest.json      id / version（package.json）、sdk（ビルドした SDK のバージョン）、entry / serverEntry、styles、games、files（SHA-256）
├── index.js           ブラウザ向けのエントリ（拡張機能の index.ts と同じく、ゲームの配列かゲーム 1 つを default export）
├── chunks/*.js        盤面（vueBoard(() => import(...))）・効果音などの遅延チャンク
├── index.css          画面のスタイル（Vue の <style> をまとめたもの）
└── server/            サーバー向けのビルド（Node 向けに解決。盤面の .vue は空のモジュール）
    ├── index.js
    └── chunks/*.js
```

- **ブラウザ向けとサーバー向けを別にビルドする**: ルールはサーバーが正本として動かします。ブラウザ向けのビルドでは Node の組み込み
  （`assert` など）が空のモジュールに置き換わり、黙って挙動が変わる（例: 麻雀で使う riichi の一盃口判定は `assert.deepStrictEqual` に頼る）ので、
  サーバーは Node 向けに解決した `server/` を読みます。
- **共有モジュールはバンドルに含めない**: SDK（公開エントリのみ）・`vue`・`vue-i18n`・`vuetify`・`three`・`zod` は、ホストと同じ実体でなければ壊れる
  （SDK の provide キーやサブゲームの解決、Vue のリアクティビティ）ので、`import { ref } from "vue"` を
  `const { ref } = await globalThis.__UGE_SHARED__.import("vue")` に書き換えます（`rewriteSharedImports.ts`）。
  ホストは読み込む前に `installSharedModules`（`@engine/extension-host/sharedModules`）で窓口を置きます。ブラウザでも Bun でも同じ仕組みで、import map は要りません。
- それ以外の依存（riichi・three の addons・他の拡張機能のコードなど）はバンドルに含めます。SDK の非公開のファイル（`@engine/sdk/GameRules` など）や
  エンジン実装（`@engine/shared`）を import しているとビルドが失敗します。
- 最後にサーバー向けのエントリを**バックエンドと同じ条件（Vue を提供しない）で読み込み**、中身から `games` を作ります。エントリのトップレベルで Vue を
  import しているなど、サーバーで読めないバンドルはここで失敗します。

## インストール

**管理画面から（推奨）**: `.ugex` を作り、管理者（バックエンドの `ADMIN_USERS`）がゲーム選択画面の「拡張機能の管理」（`/admin/extensions`）からアップロードします。
サーバーの再起動は要りません。同じ拡張機能の新しい版（package.json の version を上げたもの）をアップロードすると更新になり、古い版は進行中の部屋とリプレイのために残ります。インストール前に適合性テスト（例外・決定論・`Math.random`・`actionSchema`・マスク）を行い、通らなければ理由を表示して入れません。

```bash
bun run ext:build extensions/tictactoe --pack          # dist/ と dist の隣に <id>-<version>.ugex
bun packages/extension-builder/cli.ts pack <バンドルのディレクトリ> [--out <file.ugex>]   # ビルド済みのものを .ugex にする
```

**手で置く**: バックエンドの `EXTENSIONS_DIR`（既定はリポジトリ直下の `installed-extensions/`。gitignore 済み）の下に出力ディレクトリを置いて再起動します。

どちらの場合も:

- バックエンドと AI ワーカーは `server/index.js` を読み込んで登録します（`apps/backend/extensions/`）。
- フロントは起動時とゲーム一覧を開いたとき（と、知らないゲームの URL を開いたとき）に `GET /extensions` の一覧から `index.js` を読み込んで登録し、`styles` を `<link>` で読み込みます
  （`apps/frontend/src/extensionBundles/remoteExtensions.ts`）。
- 組み込みの拡張機能と同じ `type` のバンドル、SDK のバージョンが合わない（ホストより新しい・メジャーが違う）バンドル、
  manifest とエントリの中身が食い違うバンドルは登録しません。

置いたコードはサーバーでそのまま実行されます（署名・サンドボックスは今後の課題です）。
