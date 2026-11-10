# 変更履歴 — `@takumi-mr/uge-sdk`

この SDK の版ごとの変更です。書式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に倣います。

**版の決まり**: 0.x の間は、**マイナー（0.x.0）を上げたら破壊的変更**、パッチ（0.1.x）は追加と修正だけ（下位互換）です。
ビルダー（`@takumi-mr/uge-extension-builder`）は SDK を `~0.1.x` の peer に持つので、SDK を先に公開します。
版を上げるときは `package.json` の `version`・`SDK_VERSION`（`extension/bundle.ts`）・この CHANGELOG を一緒に更新します（`changelog.test.ts` が照合します）。

## [Unreleased]

## [0.2.3] - 2026-11-10

勝敗だけでは足りないゲーム（ポーカーの獲得チップ・麻雀の点数・目数差など）が、結果の大きさ（利得）を伝えられるようにした。

### 追加

- `GameResult.scores`（任意）: プレイヤーごとの利得（ゲームの単位のまま。高いほど良い）。勝者（`winnerIds`）とは別に決めてよい。
- `GameRuleset.scoreRange`（任意。`scores` を返すなら必須）と `ScoreRange`: 利得の取りうる範囲 `{ min, max }`。`defineFlowRuleset` の設定にも書ける。
- `normalizedUtility(result, playerId, range?)`・`isValidScoreRange(range)`: 利得を範囲で 0〜1 に直す（範囲の外は端に丸める）。利得か範囲が無ければ、勝者から 勝ち 1・引き分け 0.5・負け 0（今までどおり）。ホスト（探索 AI・学習の報酬・解析・総当たり）はこの値を使う。

書かないゲームは何も変わらない。

## [0.2.2] - 2026-11-10

強化学習・外部ボット用のテンソルアダプタが、テンソルの形を宣言できるようにした。学習側（`apps/ml`）がゲームごとの知識を持たなくてよくなる。

### 追加

- `TensorSpec`（`actionCount` / `observationShape`）と `IAITensorAdapter.spec`（任意）: 行動 ID の数と `encodeState` の形（`[チャンネル, 縦, 横]` なら畳み込みネットワークの入力、それ以外は 1 次元のベクトル）。学習サーバーが `CreateGame` の応答で伝え、`encodeState` の長さ・`encodeLegalActions` の ID が宣言と合わなければ `Reset` / `Step` でエラーにする。書かないゲームは今までどおり。

## [0.2.1] - 2026-10-19

盤面の文言（`ctx.i18n.t`・React の `useBoardI18n().t`）の書式を契約に書き、読めない文言で盤面が落ちないようにした。

### 追加

- `guardBoardTranslate(translate, warn?)`（`@takumi-mr/uge-sdk/ui/board`）: ホスト向け。文言を引く関数を、例外を投げずにキーを返すものにする（キーごとに 1 回だけ警告）。

### 変更

- `BoardI18n.t` の書式は vue-i18n のメッセージ構文だと明記した（`{name}` の埋め込み・`@:key` の参照・`|` の複数形。`@` `{` `}` `|` を文字として出すには `{'@'}` などと書く）。ホストは今までも vue-i18n で読んでいたので、挙動は変わらない。
- `BoardI18n.t` は無いキーに加え、書式の誤りで読めない文言でもキーを返す（例外を投げない）。`boardI18nFromVue` はそうする（以前は vue-i18n の例外が盤面の描画まで伝わった）。

## [0.2.0] - 2026-10-19

Vue で盤面を書く道具を `@takumi-mr/uge-sdk/ui` から新しいエントリ **`@takumi-mr/uge-sdk/vue`** に移した。React 版（`@takumi-mr/uge-sdk/react`）と同じ形になり、
`@takumi-mr/uge-sdk/ui` は UI フレームワークに依存しない部品（画面の定義・盤面の契約・`revealed`・効果音）だけになる。

**破壊的変更**。0.x の決まりどおりマイナーを上げた。ホストは系列の違う SDK（0.1.x）でビルドしたバンドルを読まない（`isSdkCompatible`）ので、
0.1.x でビルドした拡張機能は、SDK を `~0.2.0` に上げ、下の書き換えをして、ビルダー 0.2.0 でビルドし直す。

### 変更（破壊的）

- `useGameSession` / `useSelectAndMove` / `useGameHost` / `provideGameHost` / `GAME_HOST_KEY` / `defineVueBoard` / `loadVueBoard` / `boardI18nFromVue` / `VueBoardIntegration` / `VueBoardOptions` / `GameBoardEmits` は `@takumi-mr/uge-sdk/vue` から import する（`@takumi-mr/uge-sdk/ui` からは消えた）。
  ```diff
  - import { useGameSession, revealed, type GameBoardEmits, type GameBoardProps } from "@takumi-mr/uge-sdk/ui";
  + import { useGameSession, revealed, type GameBoardEmits, type GameBoardProps } from "@takumi-mr/uge-sdk/vue";
  ```
- 共有モジュールの `@engine/sdk/ui/vueBoard` は `@engine/sdk/vue` になった（形式 1 のバンドルの盤面だけが使っていた。ホストは形式 1 の盤面を出さない）。

### 追加

- `@takumi-mr/uge-sdk/vue` は盤面がよく一緒に使う `revealed`・`GameBoardProps`・`BoardI18n` も出す（React 版と同じ。Vue の盤面は 1 つの import で済む）。

### 変わらないもの

- エントリ（`index.ts`）の `vueBoard(() => import("./Board.vue"))` は今までどおり `@takumi-mr/uge-sdk/ui/GameUI` から import する（中で `@takumi-mr/uge-sdk/vue` を遅延ロードする。エントリはバックエンドも読むので Vue を読まない）。
- `defineSoundProfile`・`revealed`・`defineGameExtension` など、Vue を使わないものは `@takumi-mr/uge-sdk/ui` のまま。

## [0.1.17] - 2026-10-19

拡張機能の盤面がホストのページではなく、別オリジン扱いの iframe の中で動くようになった（ホスト側の変更。ビルダー 0.1.25 でビルドしたバンドル）。
盤面はホストのトークン・DOM に触れられない。ホストの Vue・Vuetify は借りられなくなるので、Vue の盤面は自分のアプリを作る。

### 追加

- バンドルの形式 2（`BUNDLE_FORMAT`）: ブラウザ向けのエントリが SDK・Vue・React・three・zod をすべて含み、何も共有しない。ホストは盤面の iframe の中でだけ読み込む。`SUPPORTED_BUNDLE_FORMATS`（1 と 2 を読める）・`hasIsolatedBrowserEntry(manifest)`。
- `ASSET_BASE_GLOBAL`（`globalThis.__UGE_ASSET_BASE__`）: サーバー向けのエントリが import した画像・音源の URL の前に付ける値。ホストのページはバンドルの URL を置いてからサンドボックスで読む。
- `BoardI18n.messages`: 今の言語の文言の木（無い言葉は既定の言語で埋めたもの）。iframe の中の盤面が自分の vue-i18n を作るためのもの。`boardI18nFromVue` の 3 つ目の引数で渡せる。
- `defineVueBoard(component, { setupApp })` / `vueBoard(loader, { setupApp })`: 盤面だけのアプリ（iframe の中）を作ったとき、mount の前にプラグイン（Vuetify など）を入れる。

### 変更

- `defineVueBoard`: `ctx.integrations.vue` が無ければ（iframe の中）、盤面だけのアプリを作り、`ctx.i18n` の文言の木と言語で vue-i18n を入れる（`useI18n` / `$t` は同じキーで読める）。vue-i18n がバンドルに無ければ入れない。ホストの appContext がある（組み込みのゲーム）ときは今までどおり。
- `ExtensionManifest.format` は `number`（読める形式は `SUPPORTED_BUNDLE_FORMATS`）。

## [0.1.16] - 2026-10-19

React で盤面を書けるようにした。Vue 版はこれまでどおり使え、書き換えは要らない。

### 追加

- **`@engine/sdk/react`**（公開名 `@takumi-mr/uge-sdk/react`）: React で盤面を書くための道具。
  - `defineReactBoard(Board)`: React のコンポーネントを盤面（`GameBoard`）にする。盤面のファイル（`Board.tsx`）で `export default defineReactBoard(Board)` し、`index.ts` では `ui.board: () => import("./Board")` と遅延ロードする。コンポーネントは `ReactBoardProps`（`GameBoardProps` と `onAction`）を受け取る。
  - `useGameSession(props, ruleset?)`・`useSelectAndMove(legalActions, send)`: Vue 版と同じ項目のフック（値は描いた時点のもの）。合法手は読んだときだけ計算する。
  - `useBoardI18n()`（`{ locale, t }`。言語が変わると描き直す）・`useGameHost()`・`revealed`。
  - `react` / `react-dom` は optional の peer。ホストが共有モジュールとして渡すので、バンドルには入らない（React の盤面を開いたときだけ読み込まれる）。
- **`@engine/sdk/ui/session`**: 盤面のロジックを UI フレームワークに依存しない形で取り出したもの。`sessionOf`（着席・手番・ロール・ヒント）・`legalActionsOf`・`canAct`・`isHintOf`・`outgoingAction`・`createSelectAndMove`（購読できる状態機械。状態の置き場所を差し替えられる）。Vue 版と React 版はこれを包んだもので、Canvas・Three.js の盤面（`defineGameBoard`）も直接使える。
- 共有モジュールに `@engine/sdk/react`・`@engine/sdk/ui/session`・`react`・`react/jsx-runtime`・`react-dom`・`react-dom/client` を足した（ホストのフロントが渡す。バックエンドは渡さない）。

### 変更

- Vue 版の `useGameSession` / `useSelectAndMove` の中身を `@engine/sdk/ui/session` に置き換えた。名前・引数・戻り値（`ComputedRef` / `Ref`）と挙動は変わらない（合法手を読まない盤面では `getLegalActions` を呼ばないことも同じ）。`OutgoingAction` と `MoveLike` は `@engine/sdk/ui` からも引き続き import できる。
- 拡張機能のリポジトリ（ストア）のカタログの形式 `@engine/sdk/extension/repository`（`RepositoryIndex` / `parseRepositoryIndex` / `resolveRepositoryUrl`）。ホストとビルダー（`uge-ext repo-index`）が使う内部の契約で、公開エントリではない（拡張機能のコードからは import しない）。

## [0.1.15] - 2026-10-18

### 追加

- フレームワークを使わない盤面（`defineGameBoard({ mount })`）が文言を読む `BoardContext.i18n`（`BoardI18n`: `locale`・`t(key, params)`・`onChange(listener)`）。キーは Vue の盤面の `t` と同じ（`games.<type>.board.xxx`）。ホストが渡す任意の項目なので、古いホストでは無い。
- ホスト向けの `boardI18nFromVue(locale, t)`（`@engine/sdk/ui/vueBoard`）: vue-i18n の `locale` と `t` から `BoardI18n` を作る。

## [0.1.14] - 2026-10-18

### 追加

- 重複なしの抽選: `sample(rng, items, count)`（元の配列を変えずに `count` 個。足りなければ全部）と `takeRandom(rng, items)`（1 つを抜き取って返す。配列はその場で変わる）。どちらも `nextInt(0, 残りの数 - 1)` を 1 回ずつ消費する（`splice(nextInt(0, n - 1), 1)` の繰り返しと同じ）。

## [0.1.13] - 2026-10-18

### 追加

- 乱数の抽選の共通部品（`rngHelpers.ts`）: 確率 `chance`、一様な `pickOne` / `pickIndex`、シャッフル `shuffleInPlace` / `shuffled`、重み付きの `weightedChoice` / `createWeightedTable`（`WeightedTable`）/ `weightedDrawMany`。どれも渡した `IGameRNG` だけを使い、**乱数の消費の仕方（どのメソッドを何回呼ぶか）を契約として固定**する（同じシードなら同じ結果になり、リプレイが崩れない）。重みがすべて整数（合計 2^32 以下）なら `nextInt(0, 合計 - 1)` を 1 回（確率がちょうど整数比）、小数を含めば `nextFloat()` を 1 回。空の配列・負や NaN の重み・範囲外の確率は `RangeError`。

## [0.1.12] - 2026-10-18

### 追加

- `GameDefinition.analysis.metrics`（`GameAnalysisSpec` / `GameAnalysisMetric`）: ゲームの解析（ビルダーの `uge-ext analyze`・開発サーバーの「解析」タブ）に足す、ゲーム固有の指標。終局した状態から点差などを返す関数で、平均・分布が報告に載る。
- `GameMessages.analysis`: 指標の名前の文言（キーごと）。

### 変更

- npm 版の README に、内蔵の AI の位置づけ（何もしなくても付く相手で、強さは保証しない。長いゲームではほぼランダム）と、強い AI が欲しいときの道筋（テンソルアダプタ → 強化学習 → gRPC ボット）を書いた。

## [0.1.11] - 2026-10-08

### 変更

- npm 版の README に「AI に読ませるために（同時手番・隠し情報）」を足した: 同時手番は `activePlayers` に複数の人を入れて表すこと、伏せた選択は `Secret` で包むこと、決定化、ルールの乱数は読むたびに引き直されること。

## [0.1.10] - 2026-10-08

### 変更

- npm 版の README に、レシピ「全員が同時に伏せて選び、そろったら開く」（`defineFlowRuleset`・`Secret`・`maskAction`・決定化・人数が変わる席。CI でそのまま動くことを確かめているコード）、1 手を指したときの評価の順番、`checkWinCondition` は状態だけから判定すること（終局した後の状態でも呼ばれる）、人数が変わるゲームの席の作り方、`ui.category` の値を足した。

## [0.1.9] - 2026-10-08

### 追加

- `vue-i18n` と `vuetify` を optional な peerDependencies にした（ホストが渡す版の範囲を示す。盤面の文言をホストの i18n で読むときは `vue-i18n` を devDependencies に入れる）。

### 変更

- npm 版の README に、ルールの書き方・`defineFlowRuleset`・`Secret`・`createOptions`・持ち時間・盤面の文言（i18n）の章と、最初に `~/.npmrc` を書く手順（404 のときの見分け方）を足した。
- 型（`.d.ts`）のコメントを公開名（`@takumi-mr/uge-sdk`）で書き、外からは見えない内部のパス・ゲームの例を外した。
- `defineFlowRuleset` の `checkWinCondition` / `applyWinResult` / `onStart` の説明に、決着の扱い（`applyWinResult` は書かなくてよい）と、`onStart` の時点で決まっていること（`flow.playOrder`）を足した。

## [0.1.8] - 2026-10-08

### 追加

- `defineFlowRuleset` が設定を呼んだ時点で検査し、誤りをまとめて `FlowConfigError`（`problems` に 1 行ずつ）で投げる。存在しないフェーズ名（`startPhase` / `phase.next`）、関数でない `apply` / `isValid` / `enumerate` / フック、不正な `turn.active` / `maxMoves` / `order`、手番の人が指せる手も `endIf` も無いフェーズ（そこで対局が止まる）。検査だけを行う `validateFlowConfig` も公開する。

### 変更

- 関数で書いた `phase.next` や `ctx.events.setPhase()` が存在しないフェーズを返したときの例外に、どこから来た名前かを添える（`phases.<name>.next returned: unknown phase "x" (phases: ...)`）。

## [0.1.7] - 2026-10-08

### 追加

- `GameRuleset.ownsStart`: true なら、ルールセットが受け付けない `START` をエンジンが組み込みで開始しない（開始時に手番を準備するルールセット向け）。(#175)

### 修正

- `defineFlowRuleset` で書いたゲームは常に `ownsStart: true` にした。席がそろわないうちに組み込みの `START` が来ると、手番が準備されないまま `PLAYING` になり、誰も指せなくなっていた。(#175)

## [0.1.6] - 2026-10-08

### 追加

- ターン・フェーズのヘルパー `defineFlowRuleset`（boardgame.io の turn / phases 相当）。`TurnOrder`（`DEFAULT` / `RESET` / `ONCE`）、同時手番（`active: "all" | "others"`）、`maxMoves`・`skip`・`endIf`・`onBegin` / `onEnd`、手の中で呼ぶ `ctx.events`（`endTurn` / `endPhase` / `setPhase`）。返り値は普通の `GameRuleset`。(#172)
- 部屋の持ち時間 `BaseGameState.turnClock`（`TurnClock`。エンジンが管理する）と、締切を読む `effectiveDeadline(state)`・`isAsyncGame`・`DAY_MS` / `HOUR_MS`。非同期対局（1 手 N 日）で使う。(#172)

## [0.1.5] - 2026-10-08

### 追加

- 部屋作成画面の入力欄: `integerOption` などの部品が入力欄の形（`CreateOptionField`）と既定値（`default`）を持つ。`visibleCreateOptions`、`hidden: true`、`booleanOptionWith`。検証は `applyCreateOptionsSchema` をサーバーと画面で共有する。(#170)

## [0.1.4] - 2026-10-07

### 追加

- 拡張機能に 3D モデル・テクスチャ・音源を同梱できる（`import url from "./x.glb?url&no-inline"`。ビルダーがファイルのまま出力する）。(#165)

### 修正

- 版の番号をタグ `sdk-v0.1.4` に合わせた。(#166)

## [0.1.3] - 2026-10-03

### 変更

- 拒否の理由（`explainInvalidAction`）・部屋のルールの `params` に `undefined` の項目を許し、分岐ごとに項目の違う値を戻り値の型を書かずに返せるようにした（`MessageParams`）。(#146)

## [0.1.2] - 2026-10-01

### 追加

- ヘルプの契約 `@takumi-mr/uge-sdk/ui/help`（`ui.help`: 図解 `diagrams`・チュートリアル `tutorials`・部屋のルール `roomRules`・ヒント `hints`・章のアイコン `icons`）と、本文の Markdown のサブセット（`ui/helpMarkdown`）。(#142)
- 拒否の理由 `GameRuleset.explainInvalidAction(state, action)` と、盤面のヒント（`GameBoardProps.hint`、`useGameSession` の `hint` / `isHint`）。(#142)

## [0.1.1] - 2026-09-27

### 追加

- ゲームのアイコン・背景の画像（`ui.icon` / `ui.background`。URL か `() => import("./icon.png")`）。(#135)

## [0.1.0] - 2026-09-27

最初の公開版（GitHub Packages）。

- ルールセットとエンジンの契約（`GameRuleset` / `GameDefinition` / `Secret` / `IGameRNG` / `requireRng` / `IGameEngine`）、画面の契約（`@takumi-mr/uge-sdk/ui`: `GameBoard` の `mount(el, ctx)`・`defineVueBoard`・`useGameSession`・`defineGameExtension`）、ビルド済みのバンドルの形式（`extension/bundle`）。(#123〜#134)
