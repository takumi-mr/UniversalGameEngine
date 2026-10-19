# @engine/extension-sandbox

ビルド済みの拡張機能（バンドル）のサーバー向けのコード（`server/index.js`）を、**QuickJS（WASM）の中で動かす**サンドボックス。
ゲームサーバー（`apps/backend`）・AI ワーカー・学習サーバー（`apps/rl-server`）・インストール時の適合性テストは、バンドルをホストのプロセスで
`import` せず、`@engine/extension-host/bundleDir` の `readBundleAt` からこれを通して読む。
**ブラウザのフロントも同じものを使う**: ページはサーバー向けのエントリ（ルール・文言・ヘルプ・効果音）をこのサンドボックスで読み
（`apps/frontend/src/extensionBundles/browserSandbox.ts`）、盤面は別オリジン扱いの iframe に載せる（`apps/frontend/src/boardFrame/`）。

本体は `sandboxCore.ts`（Node / Bun の API を使わない。QuickJS の WASM とゲスト側のコードは `SandboxEngine` で受け取る）。
サーバーは `sandbox.ts`（既定の `SandboxEngine`: パッケージの `.wasm` と `bun build` でまとめたゲスト側のコード、環境変数の上限）から使う。

## なぜ

管理画面からアップロードされた `.ugex`・`EXTENSIONS_DIR` に置かれたバンドルは、誰が書いたか分からないコードになりうる。
ホストのプロセスで `import` すると、ファイル・環境変数（`JWT_SECRET`・DB の接続先）・ネットワーク・子プロセスに何でも触れ、
`reduce` に無限ループがあればサーバーのスレッドが止まる。

## 何が見えて、何が見えないか

| サンドボックスの中から                                                           | 見える / 使える                                                       |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ECMAScript の組み込み（`Object`・`JSON`・`Math`・`Date`・`Map` など）            | ○                                                                     |
| `structuredClone`・`console`（足したもの。`console` はホストのログに名前付きで） | ○                                                                     |
| 共有モジュール（SDK の公開エントリのうち Vue を使わないもの・`zod`）             | ○（ホストの core と同じ。`guest/runtime.ts` がまとめて持つ）          |
| バンドル自身のファイル（相対パスの `import`）                                    | ○（サーバー向けのエントリと同じディレクトリの下。ハッシュを確かめる） |
| `Math.random`                                                                    | ホストのものを呼ぶ（適合性テストが「使った」ことを見つけられる）      |
| Node の組み込み（`node:fs`・`assert` など）・npm のパッケージ                    | ×（`import` すると読み込みが失敗する）                                |
| `process`・`require`・`fetch`・`Bun`・タイマー                                   | ×                                                                     |
| ホストのオブジェクト                                                             | ×（値はいつも JSON の複製で渡る）                                     |

ホストから渡る関数は、呼び出しの間だけ使える引数（乱数 `IGameRNG`・ヘルプの `ctx`）と、メタ系のゲームが `resolveSubGame` で引く
サブゲームのルールセットだけ。

## 上限

| 環境変数                             | 既定  | 意味                                                                                                         |
| ------------------------------------ | ----- | ------------------------------------------------------------------------------------------------------------ |
| `EXTENSION_SANDBOX_CALL_TIMEOUT_MS`  | 5000  | 1 回の呼び出し（`reduce` など。中でホストを呼び返した時間も含む）                                            |
| `EXTENSION_SANDBOX_LOAD_TIMEOUT_MS`  | 15000 | 読み込み（SDK・zod の準備と、エントリのトップレベル）                                                        |
| `EXTENSION_SANDBOX_MEMORY_MB`        | 256   | 拡張機能（バンドルの 1 版）ごとのメモリ                                                                      |
| `EXTENSION_SANDBOX_BUILD_TIMEOUT_MS` | 60000 | 最初にゲスト側のコードをまとめる `bun build`（別のプロセス）。過ぎたら止めて失敗にし、次の読み込みで作り直す |

超えるとその呼び出しが `SandboxError`（`code: "TIMEOUT"` / `"OUT_OF_MEMORY"`）になり、ホストの側では例外になるだけで済む
（サンドボックスはその後も使える）。拡張機能ごとに WASM のインスタンスを分けている。

サーバーを 1 つの実行ファイルにまとめたとき（デスクトップ版のオフラインモードのサイドカー、`apps/backend/scripts/buildSidecar.ts`）は、
QuickJS の `.wasm` も、ゲスト側のコードをまとめる `bun` もソースも無い。ビルドが両方を作って埋め込み（`UGE_SANDBOX_WASM_BASE64` /
`UGE_SANDBOX_GUEST_RUNTIME` を define）、`sandbox.ts` / `guestRuntime.ts` はそれがあれば使う。

## 境界の越え方（`codec.ts`）

- 値は JSON の文字列で渡す。状態・アクションは JSON にできる値なので、`JSON.stringify` / `JSON.parse` だけで済ませる（`isPlainData`）。
- JSON にならないものは `$uge` の印を付けたオブジェクトにする: 関数（番号で呼ぶ。関数に付いた項目 `OptionValidator.field` なども渡す）・
  `undefined`・`actionSchema`（zod の中身は渡さず、`safeParse` をサンドボックスの中で呼ぶ）。
- クラスで書いたルールセット（プロトタイプのメソッド・private フィールド）は、メソッドを元のインスタンスを `this` にして呼ぶ。
- **凍結**: ホストで凍結されていた引数はサンドボックスでも凍結する。512 文字以上の引数は直近 8 個をサンドボックスが解析・凍結して覚えておき、
  同じ中身なら番号だけを渡す（合法手を列挙して手ごとに `isValidAction` するような、同じ状態を何度も渡す呼び方が速くなる）。
  そのため **ルールは受け取った状態を書き換えてはいけない**（開発中のエンジンで動かしたときと同じく `TypeError` になる）。

## 速さ

QuickJS はインタプリタで、値は毎回複製するので、ネイティブより 5〜10 倍ほど遅い（`uge-trademarked-games` の 10 ゲームの適合性テストで計測。
報告の中身はネイティブと完全に一致）。内蔵の AI は時間で打ち切るので読む手が減る。組み込みのゲーム（`packages/extension-host/installed.ts`）は
リポジトリで見てからホストと一緒に配るコードなので、サンドボックスに入れずネイティブで動かす。

## 組み込みのゲームを入れない理由

組み込みのゲームはホストと同じ信頼の範囲（同じリポジトリでレビューされ、同じビルドで配られる）にあり、悪意のある変更ならホストのコードも
同じように書き換えられる。サンドボックスに入れても守れるものが無く、学習サーバーの `BatchSimulate`・内蔵 AI・解析が遅くなるだけなので入れない。

## ゲスト側のコード

`guest/runtime.ts`（と `guest/polyfills.ts`・`codec.ts`）は SDK・zod と一緒に `bun build` で 1 本の IIFE にし（`guestRuntime.ts`。
プロセス・Worker ごとに 1 回、別のプロセスで）、サンドボックスを作るたびに最初に評価する。同じプロセスの `Bun.build` を使わないのは、
`Bun.build` を使った Worker が終わった後に呼ぶと失敗する Bun 1.3 の不具合のため。

## Promise を返す関数

サンドボックスの関数が Promise を返したら（`ui.sound: () => import("./sound")` のような遅延ロード、async の `prepareCreateOptions`）、
ホストは呼び出しの後に溜まった処理（`executePendingJobs`）を進め、決着した値をホストの Promise にして返す（`__uge_settle`）。
サンドボックスにはタイマーも通信も無いので、待つものが無ければその場で決着する。決着しなければ `SandboxError`（`GUEST_ERROR`）にする。

## ブラウザ（フロント）

ページの中では、サーバー向けのエントリが import した画像・音源の URL の前にバンドルの URL を付ける（`globals` で
`__UGE_ASSET_BASE__` を置く。形式 2 のバンドルはそれでブラウザ向けのビルドのファイルを指す）。ゲスト側のコードはフロントのビルドの時点で
`bun build` でまとめる（`apps/frontend/vite.config.ts` の `uge-guest-runtime`）。WebAssembly のコンパイルに CSP の `'wasm-unsafe-eval'` が要る。
ゲスト側の共有モジュールには、効果音の遅延チャンクが import する `@engine/sdk/ui`（Vue を使わない部分: 画面の定義・`revealed`・効果音）もある。

## 対象外（まだ守れていないもの）

- **形式 1 のバンドルの盤面**: ブラウザ向けのエントリがページの Vue などを借りる形なので、ページでは読み込まない（盤面は出さず、JSON の表示になる）。
  ルールはサンドボックスで動く。ビルダー 0.1.25 以降でビルドし直すと盤面が iframe で出る。
- 署名（信頼モデル。`@engine/extension-host/trust`、[apps/backend/README.md](../../apps/backend/README.md) の「署名」）・`uge-ext audit`・CSP
  （`apps/frontend/src/security/csp.ts`）は、サンドボックスと iframe に加えた多層防御として残す。
- **ビルダー**: `uge-ext check` / `uge-ext dev`（作者の手元）はバンドルをネイティブで読む。作者自身のコードなので守る必要は無いが、サンドボックスでだけ
  起きる違い（凍結した引数の書き換えなど）はインストールするまで分からない。Node の組み込みの import はビルドの時点で断る。
