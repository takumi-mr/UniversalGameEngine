# @takumi-mr/uge-sdk

Universal Game Engine のゲーム拡張機能を作るための SDK です。ルール（`GameRuleset`）とエンジンの契約、ゲーム画面（盤面・効果音・文言）の契約を収めています。

拡張機能は [Universal Game Engine](https://github.com/takumi-mr/UniversalGameEngine) のホストにアップロードして動かします。拡張機能をビルドするとき、SDK はバンドルに含まれず、実行時にはホストが持つ SDK が使われます。このパッケージは、型と手元での開発・テストに使います。

## インストール

GitHub Packages で配布しています。読むだけでも GitHub のトークン（`read:packages` 権限）が必要です。
**最初に**（`npx @takumi-mr/uge-extension-builder init` を走らせる前に）、次の 2 行をホームの `~/.npmrc` に書いてください。
プロジェクトの中の `.npmrc` は、親のディレクトリに別の `node_modules` があると読まれないことがあります。

```
@takumi-mr:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```bash
export GITHUB_TOKEN=$(gh auth token)   # gh を使っている場合（read:packages 権限が要る）
```

`npm error 404 ... '@takumi-mr/...' could not be found` は、多くの場合パッケージ名の誤りではなく、`@takumi-mr` を公開の npm（registry.npmjs.org）に探しに行っている（`.npmrc` が読まれていない）ことを表します。`npm config get @takumi-mr:registry` で確かめられます。

新しいゲームは、ビルダーの雛形から始めるのがいちばん早いです（`uge-ext init`。[@takumi-mr/uge-extension-builder](https://github.com/takumi-mr/UniversalGameEngine/tree/main/packages/extension-builder) の README）。手で入れるなら:

```bash
npm install @takumi-mr/uge-sdk zod
npm install vue          # 画面を Vue で書くとき
npm install three        # @takumi-mr/uge-sdk/ui/three/BaseThreeUI を使うとき（型は @types/three）
npm install -D vue-i18n # 盤面の文言をホストの i18n で読むとき（下の「盤面の文言」）
```

vue / vue-i18n / vuetify / three / zod もホストが提供します（バンドルには入りません）。バージョンはホストに合わせてください（この SDK の peerDependencies の範囲。vue-i18n・vuetify・three は optional）。

## 使えるエントリ

| エントリ                                      | 内容                                                                                                                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@takumi-mr/uge-sdk`                          | ルールの契約: `GameRuleset` / `GameDefinition` / `Secret` / `requireRng` / 作成時オプション（`integerOption` など）/ ターン・フェーズのヘルパー `defineFlowRuleset` / 持ち時間（`effectiveDeadline`） |
| `@takumi-mr/uge-sdk/ui`                       | 画面の契約と Vue 向けの道具: `defineGameExtension` / `vueBoard` / `defineGameBoard` / `useGameSession` / `defineSoundProfile` など                                                                    |
| `@takumi-mr/uge-sdk/ui/GameUI`                | 拡張機能のエントリ（`index.ts`）用。Vue を実行しないので、サーバーが読み込んでも動く                                                                                                                  |
| `@takumi-mr/uge-sdk/ui/board` / `ui/vueBoard` | 盤面の契約（フレームワーク非依存の `mount(el, ctx)`）と Vue の盤面の包み方                                                                                                                            |
| `@takumi-mr/uge-sdk/ui/three/BaseThreeUI`     | Three.js の盤面の共通基盤                                                                                                                                                                             |
| `@takumi-mr/uge-sdk/prediction`               | クライアント側予測 `PredictiveEngine`                                                                                                                                                                 |
| `@takumi-mr/uge-sdk/helpers/ScenarioEngine`   | 分岐シナリオの評価器                                                                                                                                                                                  |
| `@takumi-mr/uge-sdk/extension/bundle`         | ビルド済みバンドルの形式（manifest・SDK の互換判定）                                                                                                                                                  |

これ以外のファイルは import できません（ホストが提供しないため、import するとバンドルがホストで動きません）。

## ルールを書く

ルールは `GameRuleset`（純粋関数の `reduce(state, action, rng)` など）を実装します。`uge-ext init` の雛形（石取り）がそのまま動く例です。

- `reduce` は state を書き換えずに新しい状態を返します（開発・テストでは state が凍結され、書き換えると例外になります）。
- 乱数は `requireRng(rng)` で受け取った乱数だけを使います（`Math.random` は `uge-ext check` が落とします）。
- `actionSchema`（zod）を必ず書きます。ホストはクライアントから届いた手をこれで検証してから `isValidAction` に渡します。`playerId` / `timestamp` は含めません（ホストが付けます）。
- 決着は `checkWinCondition` が `{ isFinished, winnerIds, message }` を返すだけで、エンジンが `status: "FINISHED"` にします（点数の精算などが要るときだけ `applyWinResult`）。
- 拒否した手の理由は `explainInvalidAction(state, action) => { code, params }`（文言は `messages.<locale>.rejections.<code>`）。
- テストは、ビルダーのテストの道具 `@takumi-mr/uge-extension-builder/testing` の `createTestMatch` が、ホストと同じ経路で手を指します。

### ターン・フェーズのヘルパー（`defineFlowRuleset`）

手番の回し方（席順・同時手番・フェーズの切り替え・開始）をヘルパーに任せ、手ごとに「合法か（`isValid`）」「状態がどう変わるか（`apply`）」「AI 用の候補（`enumerate`）」だけを書きます。返り値は普通の `GameRuleset` です。

```ts
import { z } from "zod";
import { TurnOrder, defineFlowRuleset, type FlowState } from "@takumi-mr/uge-sdk";

interface DraftState extends FlowState {
  pool: number[];
  bids: Record<string, number>;
  hands: Record<string, number[]>;
}
type DraftAction =
  | { type: "BID"; amount: number; playerId?: string }
  | { type: "PICK"; index: number; playerId?: string };

export const DraftRuleset = defineFlowRuleset<DraftState, DraftAction>({
  // flow（手番の情報）はヘルパーが足す
  setup: () => ({
    status: "WAITING",
    players: { "1": null, "2": null },
    pool: [1, 2, 3, 4],
    bids: {},
    hands: {},
  }),
  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("BID"), amount: z.number().int().min(0) }),
    z.object({ type: z.literal("PICK"), index: z.number().int().min(0) }),
  ]),
  phases: {
    // 全員が同時に 1 回ずつ入札し、そろったら取り合いへ
    bid: {
      turn: { active: "all" },
      moves: {
        BID: {
          enumerate: () => [{ type: "BID", amount: 0 }],
          apply: (s, a, ctx) => ({ ...s, bids: { ...s.bids, [ctx.playerId]: a.amount } }),
        },
      },
      endIf: (s) => Object.keys(s.bids).length === s.flow.playOrder.length,
      next: "pick",
    },
    // 席順に 1 枚ずつ取る（1 手で手番が終わる）
    pick: {
      turn: { order: TurnOrder.DEFAULT, maxMoves: 1 },
      moves: {
        PICK: {
          isValid: (s, a) => a.index < s.pool.length,
          enumerate: (s) => s.pool.map((_, index) => ({ type: "PICK" as const, index })),
          apply: (s, a, ctx) => ({
            ...s,
            pool: s.pool.filter((_, i) => i !== a.index),
            hands: {
              ...s.hands,
              [ctx.playerId]: [...(s.hands[ctx.playerId] ?? []), s.pool[a.index]!],
            },
          }),
        },
      },
    },
  },
  checkWinCondition: (s) => ({ isFinished: s.pool.length === 0 }),
});
```

- 状態の `flow` に、フェーズ・何番目の手番か・手番の順番（`playOrder`）・今の手番の人が入ります（全員に見えます）。
- **手番の終わり**: `turn.maxMoves` に達した / `turn.endIf` / 手の中で `ctx.events.endTurn()`。同時手番（`active: "all" | "others"`）では指し終えた人から手番を外し、全員そろうと手番が終わります。
- **フェーズの終わり**: `phase.endIf` / `ctx.events.endPhase()` / `ctx.events.setPhase(name)` / 手番の順番が尽きた（`TurnOrder.ONCE`）。次は `phase.next`（関数も可。無ければ同じフェーズを始め直す）。
- 手番の順番は `TurnOrder.DEFAULT` / `RESET` / `ONCE` か、`{ first, next }` を自分で書きます（`next` が `undefined` を返すとフェーズを終える）。
- **開始**: 着席が `minPlayers`（既定は全席）にそろうと開始し、`onStart` → フェーズの `onBegin` → 手番の `onBegin` の順に呼びます。`onStart` の時点で `status` は `"PLAYING"`、`flow.playOrder` は決まっています。`minPlayers` は `GameDefinition.minPlayers` と合わせます（`uge-ext check` の `start` が確かめます）。
- **決着**: `checkWinCondition` が決着を返すと、ヘルパーは手番を進めず `activePlayers` を空にし、エンジンが `status: "FINISHED"` にします。`applyWinResult` は書かなくてよいです。
- `anytime: true` の手（投了など）は手番でなくても指せ、手数に数えません。`enumerate` を書かない手は AI・ヒントの候補に入りません。
- **設定の誤りは呼んだ時点で分かります**: 存在しないフェーズ名・関数でない `apply`・不正な `turn` の値・手番の人が指せる手も `endIf` も無いフェーズは、`FlowConfigError`（`problems` に 1 行ずつ）になります。

### 隠し情報（`Secret`）

手札・山札・正解など、見せてはいけない値は `createSecret(value, visibleTo, maskedValue?)` で包みます。**包んでいない項目は観戦者を含む全員に平文で届きます。**

```ts
import { createSecret } from "@takumi-mr/uge-sdk";
hands: { [playerId]: createSecret(cards, [playerId]) },  // 本人にだけ見える
deck: createSecret(shuffled, []),                         // 誰にも見えない
```

- ホストが閲覧者ごとにマスクして配ります（見えない人には `maskedValue`、既定 `"?"`）。盤面では `revealed(x)`（`@takumi-mr/uge-sdk/ui`）で読みます。
- 手そのものに秘密がある（伏せて出す札など）ときは、ルールセットの `maskAction(state, action, viewerId)` で、他の人に配る手から隠します（`null` なら配らない）。
- `uge-ext check` が「どの項目が平文で届き、どれが誰に見えるか」の一覧を出します。
- 隠し情報があるゲームで探索系の AI（MCTS / Minimax）とヒントに読ませるには、`GameDefinition.determinizer`（見えない部分を埋める決定化）を書きます。無いと合法手からランダムに指します（`uge-ext check` が知らせます）。決定化は、マスク済みの状態の `"?"` を埋めた**完全な状態**を返し、埋めた部分は元と同じ `visibleTo` で `createSecret` に包み直します（`uge-ext check` の `determinizer` が、合法手が変わらないこと・マスクし直すと元に戻ることを確かめます）。

### 部屋を作るときのルール（`createOptions`）

部屋を作るときにプレイヤーが選べる設定は、`GameDefinition.createOptions` にキーごとの部品で書きます。**ここに書いていないキーはホストが捨てます。**

```ts
import { integerOption, oneOfOption, booleanOptionWith } from "@takumi-mr/uge-sdk";
createOptions: {
  size: integerOption(5, 15, { default: 9 }),       // ルールセットが options を省いたときの値と同じにする
  variant: oneOfOption(["classic", "quick"], { default: "classic" }),
  bonus: booleanOptionWith({ default: false }),
},
```

- 部品で書いた項目は、ホストの部屋作成画面に入力欄が出ます。文言は `messages.<locale>.options.<key>.label` / `hint`。画面に出さないものは `{ hidden: true }`。
- キーをまたぐ制約は `refineCreateOptions(options)`。値は `getInitialState(options)` に渡ります。
- `default` がルールセットの既定と一致するかは `uge-ext check` の `createOptionDefaults` が確かめます。

### 持ち時間・時間切れ

部屋の持ち時間（非同期対局の 1 手 N 日など）はホストとエンジンが管理し、ルールセットには何も書きません。時間切れのときに代わりに指す手は `getTimeoutAction(state, playerId)`（無ければ `RESIGN`、それも無ければ負け）。締切を読むときは `effectiveDeadline(state)` を使います。

## 画面を書く

### 盤面の文言（i18n）

盤面はホストの vue-i18n の下に描かれます。文言は `ui.messages.<locale>` に書くと、ホストが `games.<type>.` の下に取り込むので、盤面からは `t("games.<type>.xxx")` で読めます（`board.*` に置くのが雛形の書き方です）。

```ts
// index.ts
messages: {
  ja: { name: "...", board: { your_turn: "あなたの番です", take: "{n} 個取る" } },
  en: { name: "...", board: { your_turn: "Your turn", take: "Take {n}" } },
},
```

```vue
<script setup lang="ts">
import { useI18n } from "vue-i18n";
const { t } = useI18n();
</script>
<template>{{ t("games.my_game.board.take", { n: 3 }) }}</template>
```

`vue-i18n` はホストが渡す共有モジュールなのでバンドルには入りません。型と手元の開発のために devDependencies に入れます（この SDK の peerDependencies と同じ範囲）。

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
