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

ルール（サーバー向けのビルド）が使う SDK・zod はホストが提供します（サーバー向けのバンドルには入りません）。盤面（ブラウザ向けのビルド）は vue / vue-i18n / vuetify / three / react / zod と SDK もバンドルに含め、ホストの iframe の中で自分のものを使います（下の「盤面の文言」）。バージョンはこの SDK の peerDependencies の範囲にしてください（vue-i18n・vuetify・three・react は optional）。

## 使えるエントリ

| エントリ                                    | 内容                                                                                                                                                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@takumi-mr/uge-sdk`                        | ルールの契約: `GameRuleset` / `GameDefinition` / `Secret` / `requireRng` / 作成時オプション（`integerOption` など）/ ターン・フェーズのヘルパー `defineFlowRuleset` / 持ち時間（`effectiveDeadline`） |
| `@takumi-mr/uge-sdk/ui`                     | 画面の契約（UI フレームワークに依存しない）: `defineGameExtension` / `vueBoard` / `defineGameBoard` / `defineSoundProfile` / `revealed` など                                                          |
| `@takumi-mr/uge-sdk/ui/GameUI`              | 拡張機能のエントリ（`index.ts`）用。Vue を実行しないので、サーバーが読み込んでも動く                                                                                                                  |
| `@takumi-mr/uge-sdk/ui/board`               | 盤面の契約（フレームワーク非依存の `mount(el, ctx)`）                                                                                                                                                 |
| `@takumi-mr/uge-sdk/vue`                    | Vue で盤面を書く道具: `useGameSession` / `useSelectAndMove` / `useGameHost` / `defineVueBoard` と、`revealed` / `GameBoardProps` / `GameBoardEmits`                                                   |
| `@takumi-mr/uge-sdk/react`                  | React で盤面を書く道具: `defineReactBoard` / `useGameSession` / `useSelectAndMove` / `useBoardI18n` / `useGameHost`（下の「React の盤面」）                                                           |
| `@takumi-mr/uge-sdk/ui/session`             | 盤面のロジック（UI フレームワークに依存しない）: `sessionOf` / `legalActionsOf` / `createSelectAndMove` など。Vue 版・React 版の中身で、Canvas などの盤面からも使える                                 |
| `@takumi-mr/uge-sdk/ui/three/BaseThreeUI`   | Three.js の盤面の共通基盤                                                                                                                                                                             |
| `@takumi-mr/uge-sdk/prediction`             | クライアント側予測 `PredictiveEngine`                                                                                                                                                                 |
| `@takumi-mr/uge-sdk/helpers/ScenarioEngine` | 分岐シナリオの評価器                                                                                                                                                                                  |
| `@takumi-mr/uge-sdk/extension/bundle`       | ビルド済みバンドルの形式（manifest・SDK の互換判定）                                                                                                                                                  |

これ以外のファイルは import できません（ホストが提供しないため、import するとバンドルがホストで動きません）。

## ルールを書く

ルールは `GameRuleset`（純粋関数の `reduce(state, action, rng)` など）を実装します。`uge-ext init` の雛形（石取り）がそのまま動く例です。

- `reduce` は state を書き換えずに新しい状態を返します（開発・テストでは state が凍結され、書き換えると例外になります）。
- 乱数は `requireRng(rng)` で受け取った乱数だけを使います（`Math.random` は `uge-ext check` が落とします）。確率（`chance`）・一様な選択（`pickOne`）・重複なしの抽選（`sample` / `takeRandom`）・シャッフル（`shuffled`）・重み付きの抽選（`weightedChoice` / `createWeightedTable` / `weightedDrawMany`）は SDK の部品を使えます。乱数の消費の仕方が固定してあるので、同じシードなら同じ結果になります（例: `createWeightedTable([4, 2], [1, 9]).pick(rng)` は 1 割で 4）。
- `actionSchema`（zod）を必ず書きます。ホストはクライアントから届いた手をこれで検証してから `isValidAction` に渡します。`playerId` / `timestamp` は含めません（ホストが付けます）。
- 決着は `checkWinCondition` が `{ isFinished, winnerIds, message }` を返すだけで、エンジンが `status: "FINISHED"` にします（点数の精算などが要るときだけ `applyWinResult`）。
- `checkWinCondition` は**状態だけから**判定します。`status` を見て決着なしを返さないでください。終局した後の状態でも（勝者の記録・レーティング・テストの `result` のために）呼ばれ、そこで `isFinished: false` を返すと勝者が分からなくなります。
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
- **人数が変わるゲーム**（2〜4 人など）: `setup` の `players` に最大人数ぶんの席（`null`）を作り、`minPlayers` に開始に要る人数を書きます（`GameDefinition.minPlayers` / `maxPlayers` と合わせる）。手番の順番（`flow.playOrder`）は着席した人だけになります。
- **開始**: 着席が `minPlayers`（既定は全席）にそろうと開始し、`onStart` → フェーズの `onBegin` → 手番の `onBegin` の順に呼びます。`onStart` の時点で `status` は `"PLAYING"`、`flow.playOrder` は決まっています。`minPlayers` は `GameDefinition.minPlayers` と合わせます（`uge-ext check` の `start` が確かめます）。
- **決着**: `checkWinCondition` が決着を返すと、ヘルパーは手番を進めず `activePlayers` を空にし、エンジンが `status: "FINISHED"` にします。`applyWinResult` は書かなくてよいです。
- `anytime: true` の手（投了など）は手番でなくても指せ、手数に数えません。`enumerate` を書かない手は AI・ヒントの候補に入りません。
- **1 手を指したときの順番**: 手の `apply` → 決着していれば（`checkWinCondition`）手番を止めて終わり → 手番の手数を数える → `phase.endIf` が true（か `endPhase()` / `setPhase()`）ならフェーズの `onEnd` → 決着していれば終わり → 次のフェーズの `onBegin` → 次のフェーズの `endIf`（true ならまた終える）→ 最初の手番の `onBegin`。フェーズを終えないときは、`turn.endIf` か手数で手番を終え、次の手番の `onBegin`。最後にエンジンが `checkWinCondition` で決着を確かめます。全員の手がそろったときの精算は `phase.onEnd` に書けば、決着の判定に間に合います（下のレシピ）。
- **設定の誤りは呼んだ時点で分かります**: 存在しないフェーズ名・関数でない `apply`・不正な `turn` の値・手番の人が指せる手も `endIf` も無いフェーズは、`FlowConfigError`（`problems` に 1 行ずつ）になります。

### レシピ: 全員が同時に伏せて選び、そろったら開く

入札・同時の行動選択など、よくある形です。伏せた選択は `createSecret` で本人にだけ見せ、手そのものは `maskAction` で他の人に配らず、全員がそろったら `phase.onEnd` で開いて精算します。探索 AI に読ませるための決定化も付けています（`GameDefinition.determinizer` に渡す）。席は 3 つ作り、2 人から始められるようにしています。

<!-- recipe:sealed-picks -->

```ts
// 全員が同時に伏せて選び、そろったら開く（2〜3 人。1〜3 を選び、他の人と重ならなければその数が点になる）
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  type FlowState,
  type IAIStateDeterminizer,
  type Secret,
} from "@takumi-mr/uge-sdk";

export const ROUNDS = 3;

export interface SealedState extends FlowState {
  /** 今のラウンド（1 始まり。ROUNDS を超えたら終局） */
  round: number;
  /** 今のラウンドの伏せた選択（本人にだけ見える） */
  picks: Record<string, Secret<number>>;
  /** 開いた選択（ラウンドごと。全員に見える） */
  revealed: Record<string, number>[];
  scores: Record<string, number>;
}

export type SealedAction = { type: "PICK"; value: number; playerId?: string };

export const SealedRuleset = defineFlowRuleset<SealedState, SealedAction>({
  // 席は最大人数ぶん作り、開始に要る人数を minPlayers に書く（GameDefinition.minPlayers と同じにする）
  setup: () => ({
    status: "WAITING",
    players: { "1": null, "2": null, "3": null },
    round: 1,
    picks: {},
    revealed: [],
    scores: {},
  }),
  minPlayers: 2,
  actionSchema: z.object({ type: z.literal("PICK"), value: z.number().int().min(1).max(3) }),
  // onStart の時点で flow.playOrder（着席した人）は決まっている
  onStart: (s) => ({ ...s, scores: Object.fromEntries(s.flow.playOrder.map((id) => [id, 0])) }),
  phases: {
    pick: {
      // 全員が同時に 1 回ずつ。指した人から手番を外す
      turn: { active: "all" },
      // ラウンドの始めに前の選択を片付ける（endIf はこの後にも確かめられるので、空にしておけばすぐには終わらない）
      onBegin: (s) => ({ ...s, picks: {} }),
      moves: {
        PICK: {
          enumerate: () => [1, 2, 3].map((value) => ({ type: "PICK" as const, value })),
          // 選んだ数は本人にだけ見える Secret にする
          apply: (s, a, ctx) => ({
            ...s,
            picks: { ...s.picks, [ctx.playerId]: createSecret(a.value, [ctx.playerId]) },
          }),
        },
      },
      // 全員がそろったらフェーズを終える → onEnd で開いて精算する
      endIf: (s) => Object.keys(s.picks).length === s.flow.playOrder.length,
      onEnd: (s) => {
        const picks = Object.fromEntries(Object.entries(s.picks).map(([id, p]) => [id, p.value]));
        const counts = new Map<number, number>();
        for (const v of Object.values(picks)) counts.set(v, (counts.get(v) ?? 0) + 1);
        const scores = { ...s.scores };
        for (const [id, v] of Object.entries(picks)) if (counts.get(v) === 1) scores[id]! += v;
        return { ...s, picks: {}, revealed: [...s.revealed, picks], scores, round: s.round + 1 };
      },
      // 同じフェーズを次のラウンドとして始め直す（onBegin が呼ばれる）
      next: "pick",
    },
  },
  // 選んだ数は手そのものに入っているので、他の人・観戦者には手を配らない（伏せた札は状態の "?" で分かる）
  maskAction: (_s, a) => (a.type === "PICK" ? null : a),
  // 状態だけから判定する（status は見ない。終局した後の状態でも呼ばれる）
  checkWinCondition: (s) => {
    if (s.round <= ROUNDS) return { isFinished: false };
    const best = Math.max(...Object.values(s.scores));
    return {
      isFinished: true,
      winnerIds: Object.keys(s.scores).filter((id) => s.scores[id] === best),
    };
  },
});

/**
 * 決定化: 探索 AI は見えない情報をここで埋めた状態で読む。マスク済みの状態では、自分の選択には数が、
 * 他の人の選択には "?" が入っている。"?" をありうる値で埋め、全員の選択を元と同じ visibleTo の Secret に包み直す
 */
export const SealedDeterminizer: IAIStateDeterminizer<SealedState> = {
  determinize(masked, _viewer, rng) {
    const picks = Object.fromEntries(
      Object.entries(masked.picks).map(([id, pick]) => {
        const seen: unknown = pick;
        // 探索 AI は必ず rng を渡す（直接呼んだときに無ければ決まった値で埋める）
        const value = typeof seen === "number" ? seen : 1 + Math.floor((rng?.nextFloat() ?? 0) * 3);
        return [id, createSecret(value, [id])];
      }),
    );
    return { ...masked, picks };
  },
};
```

```ts
// index.ts
defineGameExtension({ type: "sealed_picks", ruleset: SealedRuleset, determinizer: SealedDeterminizer, minPlayers: 2, maxPlayers: 3, ... });
```

このコードは、そのまま動くことを CI で確かめています（適合性テスト・`createTestMatch` での対局・決定化の検査）。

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

### AI に読ませるために（同時手番・隠し情報）

ホストの探索 AI（MCTS / ISMCTS）とヒントは、ルールセットの `getLegalActions` / `reduce` / `checkWinCondition` だけで読みます。正しく読ませるために、次の約束を守ってください。

- **同時手番は `activePlayers` に複数の人を入れて表します**（`defineFlowRuleset` の `active: "all"` / `"others"` はそうなっています）。AI は、合法手を持つ人が複数いる局面を同時手番として、全員が互いの手を見ずに選ぶものとして読みます。1 人ずつ順に手番を回して同時のふりをすると、AI は後の人が先の人の手を見て選ぶものとして読んでしまいます。
- **伏せた選択は `createSecret` で本人にだけ見せます**。包まないと、AI の読みの中でも相手の手が見えます。
- **見えない情報があるなら決定化（`GameDefinition.determinizer`）を書きます**。もう伏せて出された相手の手は、決定化で埋めた値として読まれます。無いと、見えない情報がある局面では合法手からランダムに指します（`uge-ext check` が知らせます）。
- ルールの中の乱数（山札・ダイス）は、AI が読むたびに引き直されます。`reduce` は `requireRng(rng)` の乱数だけを使ってください。
- AI は思考時間の上限の中で読むので、`getLegalActions` と `reduce` が重いほど読める手数が減ります。

**内蔵の AI の位置づけ**: ホストに内蔵した AI は、作者が何もしなくても、どのゲームにも対戦相手とヒントが付くようにするためのもので、強さは保証しません（どの手が「まともな手」かはゲームごとに違うため）。

- 短いゲーム（三目並べ・リバーシなど）では、ひととおり筋の良い手を指します。
- 長いゲーム（チェス・囲碁・将棋のように、ランダムに指すと数百手かかるもの）では、先読みが終局まで届かず、ほぼランダムに近い手になります。これは分かっている限界で、不具合ではありません。
- 隠し情報があるゲームは、決定化を書けば相手の手札を覗かずに読めるようになります（書かなければランダム）。

**強い AI が欲しいとき**は、外部の AI をつなぎます。

1. 拡張機能にテンソルアダプタ（`IAITensorAdapter`。局面 ⇄ 数値の配列・手 ⇄ 番号の変換）を書き、`GameDefinition.tensorAdapter` に付けます。
2. ホストの強化学習（AlphaZero 風・DQN）で学習させます: [apps/ml/README.md](https://github.com/takumi-mr/UniversalGameEngine/blob/main/apps/ml/README.md) の「別のゲームを学習させるには」。
3. 学習したモデル（や自作のエンジン）を、gRPC ボットとして対局相手にします: 同じ README の「学習済みモデルと対局する」と、ホストの [登録済みボット](https://github.com/takumi-mr/UniversalGameEngine/blob/main/apps/backend/README.md)。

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

### 解析の指標（`analysis.metrics`）

ビルダーの `uge-ext analyze`（と開発サーバーの「解析」タブ）は、手数・合法手の数・席ごとの勝率などをどのゲームにも測ります。点差や残り枚数のように、そのゲームでしか意味の無い値は `GameDefinition.analysis.metrics` に書きます。終局した状態ごとに呼ばれ、平均・分布が報告に載ります（`undefined` を返した対局は数えません）。ルールの設定を振って比べるときの物差しになります。

```ts
analysis: {
  metrics: {
    // 終局した状態（マスク前）。playerIds は着席順
    margin: (state, { playerIds }) => Math.abs(state.scores[playerIds[0]] - state.scores[playerIds[1]]),
  },
},
```

画面の文言は `messages.<locale>.analysis.<キー>`（無ければキーをそのまま出します）。

### 持ち時間・時間切れ

部屋の持ち時間（非同期対局の 1 手 N 日など）はホストとエンジンが管理し、ルールセットには何も書きません。時間切れのときに代わりに指す手は `getTimeoutAction(state, playerId)`（無ければ `RESIGN`、それも無ければ負け）。締切を読むときは `effectiveDeadline(state)` を使います。

## 画面を書く

### ゲームの定義の `ui`

`defineGameExtension({ ..., ui: { category, board, messages, icon?, background?, sound?, help? } })`。`category` は `"Board Games"` / `"Card Games"` / `"Puzzles"` / `"Special"` のどれか（ホストのゲーム一覧の分類）です。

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

`vue-i18n` はバンドルに入ります（盤面はホストの iframe の中で、自分の Vue アプリと vue-i18n で動きます。文言はホストの文言の木 `ctx.i18n.messages` から作るので、キーはホストと同じです）。devDependencies に入れてください（この SDK の peerDependencies と同じ範囲）。

**文言の書式は vue-i18n のメッセージ構文です**（Vue の盤面の `t`、React の `useBoardI18n().t`、Vue を使わない盤面の `ctx.i18n.t` のどれも同じ）。
`{n}` は params で埋め、`@:key` は別の文言への参照、`|` は複数形の区切りになります。`@` `{` `}` `|` を文字として出すときは `{'@'}` / `{'{'}` / `{'}'}` / `{'|'}` と書きます
（`"mail@example.com"` と書くと読めず、`"mail{'@'}example.com"` なら読めます）。`npm run check`（`uge-ext check` の `messageSyntax`）が読めない文言を見つけます。
ゲームの名前・説明（`name` / `description`）と解析の指標（`analysis`）も同じ構文で読まれます。ルールの説明（`rules`）・ヘルプ（`tabs` / `glossary` / `tutorials` / `roomRules` / `rejections`）・部屋作成画面の入力欄（`options`）は生の文字列として出るので、エスケープは要りません。

盤面は**ホストのページとは別オリジン扱いの iframe** の中で動きます（SDK 0.1.17 / ビルダー 0.1.25 から）。ホストのトークン・DOM には触れられず、ホストの Vuetify のコンポーネントも使えません。色はホストのテーマの CSS 変数（`rgb(var(--v-theme-surface))` など）がそのまま使えます。Vuetify などのプラグインを使うなら、`vueBoard(() => import("./Board.vue"), { setupApp: async (app) => { const { createVuetify } = await import("vuetify"); app.use(createVuetify()); } })` のように自分で入れます。

### Vue を使わない盤面（`defineGameBoard`）

Canvas・Three.js・PixiJS などで直接描くなら、`defineGameBoard({ mount(el, ctx) { ... return { update, unmount } } })` を default export するファイルを `ui.board: () => import("./board")` で遅延ロードします（`uge-ext init --template canvas` の雛形）。

- `mount` では `el` の中にだけ要素を作り、`update(props)` で描き直し、`unmount()` で作った要素・イベント・監視をすべて片付けます。
- 手番・指せる手は `@takumi-mr/uge-sdk/ui/session` の `sessionOf(props)`（着席・手番）と `legalActionsOf(props, session, Ruleset)`（合法手）で決めます（`useGameSession` の中身と同じ）。`ctx.send` には `outgoingAction(session, props.myPlayerId, action)` で `playerId` を付けて送ります（観戦者なら `undefined` が返るので送らない）。駒を選んで動かすゲームは `createSelectAndMove(() => legal, send)` の `subscribe` で描き直します。
- 文言は `ctx.i18n.t("games.<type>.board.xxx", params)`（Vue の盤面の `t` と同じキー）。言語が変わったら `ctx.i18n.onChange(render)` で描き直し、返った関数を `unmount` で呼びます。`ctx.i18n` は 0.1.15 で足したので、古いホストでは無いことがあります（`ctx.i18n?.t(...) ?? key`）。

### React の盤面（`@takumi-mr/uge-sdk/react`）

盤面を React で書くこともできます（`uge-ext init --template react` の雛形）。Vue の盤面と同じホストで動き、道具も同じ項目です。

```tsx
// src/Board.tsx（盤面だけを書くファイル。サーバー向けのビルドでは空になる）
import {
  defineReactBoard,
  useBoardI18n,
  useGameSession,
  type ReactBoardProps,
} from "@takumi-mr/uge-sdk/react";
import { MyRuleset, type MyAction, type MyState } from "./rules";

function Board(props: ReactBoardProps<MyState, MyAction>) {
  const { t } = useBoardI18n();
  const { isMyTurn, can, send } = useGameSession(props, MyRuleset);
  return (
    <button
      disabled={!can((a) => a.type === "TAKE")}
      onClick={() => send({ type: "TAKE", count: 1 })}
    >
      {isMyTurn ? t("games.my_game.board.take", { n: 1 }) : t("games.my_game.board.wait")}
    </button>
  );
}

export default defineReactBoard(Board);
```

```ts
// src/index.ts（トップレベルで React や .tsx を import しない。サーバーも読む）
ui: { category: "Board Games", board: () => import("./Board"), messages: { ja: {...}, en: {...} } },
```

- `useGameSession(props, Ruleset)` は `isPlayer` / `isPlaying` / `isMyTurn` / `myRole` / `legalActions` / `can` / `send` / `hint` / `isHint`（Vue 版と同じ。値は描いた時点のもの）。`send` が `playerId` を付け、観戦者なら送りません。
- 駒を選んで動かすゲームは `useSelectAndMove(legalActions, send)`（`selected` / `pending` / `isSelectable` / `isTarget` / `click` / `choose` / `cancel`）。
- 文言は `useBoardI18n()` の `t("games.<type>.board.xxx")`（Vue の盤面の `t` と同じキー）。言語が変わると描き直します。ホストのサービスは `useGameHost()`。
- `react` / `react-dom` はブラウザ向けのバンドルに入ります（盤面はホストの iframe の中で動きます）。devDependencies に入れ、`tsconfig.json` は `"jsx": "react-jsx"` にします。
- ホストの Vue（i18n・Vuetify の部品）は React の盤面には渡りません。見た目は自前の CSS で書き、クラスにゲームの接頭辞を付けてホストや他のゲームとぶつからないようにします。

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
