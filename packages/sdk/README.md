# @engine/sdk — Universal Game Engine SDK

> **このリポジトリの外でゲームを作る方へ**: これはワークスペースの中で SDK を開発する人向けの文書です（名前は `@engine/sdk`）。
> 公開版 `@takumi-mr/uge-sdk` の使い方は [README.npm.md](https://github.com/takumi-mr/UniversalGameEngine/blob/main/packages/sdk/README.npm.md)（npm でインストールしたパッケージの README と同じ）を見てください。

エンジンに追加するゲーム（拡張機能）と、エンジン本体・ホストの画面との**契約**だけを収めたパッケージです。2 層に分かれています。

- **`@engine/sdk`（コア）**: ルールセットとエンジンの契約。実行時の依存はありません（zod も不要。`actionSchema` は `safeParse` を持つ構造的な型）。バックエンドとルールセットはここだけを使います。
- **`@engine/sdk/prediction`**: クライアント側予測 `PredictiveEngine`（自分の入力をローカルに即時適用し、サーバー確定状態に巻き戻して未確認の入力を再適用する。ローカルのエンジンは `IGameEngine` で受け取るので、画面ではホストの `useGameHost().createLocalEngine(ruleset)` を渡す）と、ロールバック方式のネットコード向けの入力予測（`InputPredictor` の契約、既定の予測器 `HoldLastInputPredictor`、成績の物差し `PredictionStats`、オフライン評価 `evaluatePredictor`）。依存なし。詳しくは [prediction/README.md](./prediction/README.md)。
- **`@engine/sdk/ui`**: ゲーム画面（盤面・効果音）の契約と、ルールと画面をまとめた拡張機能の定義。UI フレームワークに依存しません（盤面の契約 `GameBoard` の `mount(el, ctx)`、Vue 版・React 版の共通の中身 `ui/session.ts`）。
- **`@engine/sdk/vue`** / **`@engine/sdk/react`**: 盤面を Vue / React で書く道具（`defineVueBoard` / `defineReactBoard`・`useGameSession`・`useSelectAndMove`・`useGameHost`）。同じ項目で、中身はどちらも `ui/session.ts`。`vue` / `react` を optional な peerDependency として要求します。

ルール・画面・効果音をまとめた拡張機能の雛形は [`templates/`](./templates/game-extension/README.md) にあります（`game-extension/` = 石取り、`card-game/` = 隠し情報のあるカードゲーム、`board-game/` = 盤上で駒を動かすゲーム、`simultaneous/` = 全員が同時に伏せて選ぶゲーム、`puzzle/` = 1 人用パズル、`canvas/` = Vue を使わない盤面、`react/` = React の盤面）。新しいゲームは近いものをコピーして始めます（リポジトリの外では `uge-ext init --template <id>`）。
既存のゲームはすべて拡張機能として [`extensions/`](../../extensions/README.md) にあります。

> ワークスペースの中では `@engine/sdk`（`workspace:*`、TypeScript のソースのまま）として使い、リポジトリの外の作者には
> **`@takumi-mr/uge-sdk`**（GitHub Packages、MIT）として配ります。下の「配布」を参照してください。

## 公開しているもの

### `@engine/sdk`

| モジュール                                                   | 内容                                                                                                                                                                                                                                                                                                                        | 主な利用者                           |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| [`GameRules.ts`](./GameRules.ts)                             | `GameRuleset<TState, TAction, TOptions>`、`BaseGameState` / `BaseGameAction`、`BuiltinAction`、`GameResult`、`Secret<T>` / `createSecret` / `isSecret`、`Masked<T>`、`ActionSchema`、`GameRecord`                                                                                                                           | ゲーム作者                           |
| [`GameDefinition.ts`](./GameDefinition.ts)                   | `GameDefinition`（ルールセット + ルールのバージョン + ロビー用メタデータ + 任意の `tensorAdapter` / `createOptions` / `refineCreateOptions`）、`AnyGameDefinition`、`defineGame()`                                                                                                                                          | ゲーム作者・ゲームレジストリ         |
| [`IGameRNG.ts`](./IGameRNG.ts)                               | 乱数生成器のインターフェース                                                                                                                                                                                                                                                                                                | ゲーム作者                           |
| [`requireRng.ts`](./requireRng.ts)                           | `requireRng(rng)` — エンジンが渡す RNG を必須として受け取る                                                                                                                                                                                                                                                                 | ゲーム作者                           |
| [`rngHelpers.ts`](./rngHelpers.ts)                           | 乱数の抽選の共通部品: `chance` / `pickOne` / `pickIndex` / `takeRandom` / `sample` / `shuffleInPlace` / `shuffled` / `weightedChoice` / `createWeightedTable` / `weightedDrawMany`。乱数の消費の仕方を固定してあり、同じシードなら同じ結果                                                                                  | ゲーム作者                           |
| [`IAITensorAdapter.ts`](./IAITensorAdapter.ts)               | `IAITensorAdapter` — 状態 ⇄ テンソル・行動 ID の変換（強化学習・gRPC の外部ボット用。任意）。`GameDefinition.tensorAdapter` に付けると、ホストが `aiTensorRegistry` に登録する                                                                                                                                              | ゲーム作者・AI                       |
| [`rulesVersion.ts`](./rulesVersion.ts)                       | `isRulesVersionCompatible` / `parseRulesVersion` / `LEGACY_RULES_VERSION` — ルールのバージョン（semver）の互換判定（メジャーが同じなら互換。0.x はマイナー）                                                                                                                                                                | ホスト                               |
| [`options.ts`](./options.ts)                                 | `OptionValidator` / `CreateOptionsSchema` と `integerOption` / `numberOption` / `booleanOption` / `booleanOptionWith` / `oneOfOption` / `stringOption` / `withOptionField` — 部屋作成時の options の検証と、部屋作成画面の入力欄の形（`CreateOptionField`）。`applyCreateOptionsSchema` / `visibleCreateOptions` はホスト用 | ゲーム作者・ホスト                   |
| [`flow.ts`](./flow.ts)                                       | `defineFlowRuleset` — ターン・フェーズを宣言的に書いて `GameRuleset` を作るヘルパー（boardgame.io の turn / phases 相当）。`TurnOrder`（`DEFAULT` / `RESET` / `ONCE`）、`FlowState` / `FlowContext`、手の中で呼ぶ `ctx.events`（`endTurn` / `endPhase` / `setPhase`）                                                       | ゲーム作者                           |
| [`turnClock.ts`](./turnClock.ts)                             | `effectiveDeadline(state)`（ルールセットの `turnDeadline` と部屋の持ち時間 `turnClock` の早い方）、`isAsyncGame`、`DAY_MS` / `HOUR_MS`。持ち時間の型 `TurnClock` は `GameRules.ts`                                                                                                                                          | ホスト・ゲーム作者                   |
| [`subGame.ts`](./subGame.ts)                                 | `resolveSubGame` / `setSubGameResolver` — 他のゲームを種目として遊ぶメタ系（Decathlon）がホストのレジストリからゲームを引く窓口                                                                                                                                                                                             | ゲーム作者・ホスト                   |
| [`validateClientAction.ts`](./validateClientAction.ts)       | クライアント由来のアクションの構造検査 + actionSchema（ホストが適用前に通す。メタ系は種目のアクションの検証にも使う）                                                                                                                                                                                                       | ホスト・メタ系のゲーム               |
| [`IAIStateDeterminizer.ts`](./IAIStateDeterminizer.ts)       | 不完全情報ゲームの決定化（入力はマスク済みの状態、出力は `Secret` を包み直した完全な状態）。`GameDefinition.determinizer` に付けると、ホストの探索 AI が相手の手札などを覗かずに読む（任意）                                                                                                                                | ゲーム作者・AI                       |
| [`helpers/ScenarioEngine.ts`](./helpers/ScenarioEngine.ts)   | 分岐シナリオの評価器（複数のゲームが使う純粋な部品。バレルには含めない）                                                                                                                                                                                                                                                    | ゲーム作者                           |
| [`extension/bundle.ts`](./extension/bundle.ts)               | ビルド済みの拡張機能（バンドル）とホストの契約: `ExtensionManifest` / `parseExtensionManifest`、`SDK_VERSION` / `isSdkCompatible`、共有モジュール（`SHARED_MODULE_IDS` / `SHARED_MODULES_GLOBAL`）。バレルには含めない                                                                                                      | ホスト・ビルダー                     |
| [`extension/loader.ts`](./extension/loader.ts)               | `loadExtensionBundle` / `extensionsFromEntry` — バンドルを読み込んで検査する（manifest・SDK の互換・エントリの中身）。ホストとビルダーが共通で使う（公開エントリではない）                                                                                                                                                  | ホスト・ビルダー                     |
| [`extension/sharedModules.ts`](./extension/sharedModules.ts) | `installSharedModules` / `SharedModuleLoaders` — バンドルに共有モジュールを渡す窓口（`globalThis.__UGE_SHARED__`）。渡す中身は読み込む側が決める（公開エントリではない）                                                                                                                                                    | ホスト・ビルダー                     |
| [`extension/signature.ts`](./extension/signature.ts)         | バンドルの署名（Ed25519）: `signManifest` / `verifyBundleSignature` / `generateSigningKey` / `parseTrustedKeys`（`EXTENSION_TRUSTED_KEYS` の書式）、`signature.json` の形式。ホストとビルダーが共通で使う（公開エントリではない）                                                                                           | ホスト・ビルダー                     |
| [`extension/repository.ts`](./extension/repository.ts)       | ストアのカタログ `uge-repository.json` の形式: `RepositoryIndex` / `parseRepositoryIndex` / `resolveRepositoryUrl`。`uge-ext repo-index` が作り、ホストが読む（公開エントリではない）                                                                                                                                       | ホスト・ビルダー                     |
| [`GameEngine.ts`](./GameEngine.ts)                           | `IGameEngine`（エンジンの公開インターフェース）、`DispatchOptions`、`EngineReplayData`、`ClientActionResult`                                                                                                                                                                                                                | ホスト（サーバー・クライアント・AI） |

### `@engine/sdk/ui`

| モジュール                                             | 内容                                                                                                                                                                                                                                                                                                                                 | 主な利用者                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| [`ui/board.ts`](./ui/board.ts)                         | 盤面の契約（フレームワーク非依存）: `GameBoard`（`mount(el, ctx)` → `MountedBoard { update, unmount }`）/ `BoardContext`（`props` / `send` / `host` / `i18n` / `integrations`。`i18n` は Vue を使わない盤面が文言を読む `BoardI18n`）/ `GameBoardProps` / `GameHost` / `defineGameBoard`                                             | ゲーム作者・フロントのホスト |
| [`ui/GameUI.ts`](./ui/GameUI.ts)                       | `GameUIDefinition`（カテゴリ・盤面 `board`・効果音・文言 `messages`・部屋作成前のフック `prepareCreateOptions`）/ `defineGameUI`、`vueBoard(() => import("./X.vue"))`（エントリ用。Vue を遅延ロードする）、`GameBoardEmits`（Vue の盤面のイベント）、`GameExtension` / `AnyGameExtension` / `defineGameExtension` / `getExtensionUI` | ゲーム作者・フロントのホスト |
| [`ui/help.ts`](./ui/help.ts)                           | ヘルプの契約: `GameHelp`（`ui.help`: 図解 `diagrams`・チュートリアル `tutorials`・部屋ごとのルール `roomRules`・ヒント `hints`・章のアイコン `icons`）/ `HelpScene` / `HelpTutorial` / `TutorialStep` / `HELP_VIEWER_ID`。文言の形は冒頭のコメント（`@engine/sdk/ui/GameUI` からも import できる）                                   | ゲーム作者・フロントのホスト |
| [`ui/helpMarkdown.ts`](./ui/helpMarkdown.ts)           | ヘルプの本文の Markdown のサブセットの構文解析（`parseHelpMarkdown`。HTML を解釈しない構文木を返す）・参照（`::board` / `[[用語]]`）の収集                                                                                                                                                                                           | フロントのホスト・ビルダー   |
| [`ui/session.ts`](./ui/session.ts)                     | 盤面のロジック（UI フレームワークに依存しない）: `sessionOf`（着席・手番・ロール・ヒント）/ `legalActionsOf` / `canAct` / `isHintOf` / `outgoingAction` / `createSelectAndMove`（購読できる状態機械）。Vue 版・React 版はこれを包む                                                                                                  | ゲーム作者                   |
| [`ui/revealed.ts`](./ui/revealed.ts)                   | `revealed(secret)` — サーバーから届いた（展開済みの）`Secret<T>` を読む                                                                                                                                                                                                                                                              | ゲーム作者                   |
| [`ui/three/BaseThreeUI.ts`](./ui/three/BaseThreeUI.ts) | Three.js の盤面の共通基盤（`three` は optional peer。バレルに含めない）                                                                                                                                                                                                                                                              | ゲーム作者                   |
| [`ui/sound.ts`](./ui/sound.ts)                         | `GameSoundProfile` / `defineSoundProfile`（効果音・BGM の定義）、`normalizeCues`                                                                                                                                                                                                                                                     | ゲーム作者・フロントのホスト |

### `@engine/sdk/vue`

| モジュール                                             | 内容                                                                                                                                                                                                                                                                                                                                   | 主な利用者                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| [`vue/vueBoard.ts`](./vue/vueBoard.ts)                 | `defineVueBoard(Component, { setupApp? })` — Vue の盤面コンポーネントを `GameBoard` に包む（`ctx.integrations.vue` があればホストの appContext の下に render。無ければ（盤面の iframe の中）自分のアプリを作り、`ctx.i18n.messages` で vue-i18n を入れる）。ホスト向けの `boardI18nFromVue(locale, t, messages?)`（`ctx.i18n` を作る） | ゲーム作者・フロントのホスト |
| [`vue/useGameSession.ts`](./vue/useGameSession.ts)     | `useGameSession(props, emit, ruleset)` — `isPlayer` / `isMyTurn` / `legalActions` / `can` / `send`、ヒント・ヘルプのおすすめの手 `hint` / `isHint`                                                                                                                                                                                     | ゲーム作者                   |
| [`vue/useSelectAndMove.ts`](./vue/useSelectAndMove.ts) | 「駒を選ぶ → 移動先を選ぶ」の状態機械（合法手だけから判定）                                                                                                                                                                                                                                                                            | ゲーム作者                   |
| [`vue/gameHost.ts`](./vue/gameHost.ts)                 | `useGameHost()` / `provideGameHost()` — Vue の盤面からホストのサービス（`GameHost` の `createLocalEngine(ruleset)`: サーバーと同じ仕組みでルールを動かすローカルのエンジン）を取り出す。フレームワークを使わない盤面は `ctx.host`                                                                                                      | ゲーム作者・フロントのホスト |

`@engine/sdk/vue`（`vue/index.ts`）は盤面がよく一緒に使う `revealed`・`GameBoardProps`・`BoardI18n` も出すので、Vue の盤面は 1 つの import で済みます。

### `@engine/sdk/react`

| モジュール                           | 内容                                                                                                                                                                                                                                                                                                                                                                                           | 主な利用者 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| [`react/index.ts`](./react/index.ts) | React で盤面を書く道具: `defineReactBoard(Component)`（`GameBoard` に包む。コンポーネントは `ReactBoardProps` = `GameBoardProps` + `onAction`）/ `useGameSession(props, ruleset?)` / `useSelectAndMove(legalActions, send)`（Vue 版と同じ項目。中身は `ui/session.ts`）/ `useBoardI18n()`（`ctx.i18n`）/ `useGameHost()` / `revealed`。`react` / `react-dom` は optional peer で、ホストが渡す | ゲーム作者 |

React の盤面は、盤面のファイル（`Board.tsx`）で `export default defineReactBoard(Board)` し、エントリでは `ui.board: () => import("./Board")` と遅延ロードします（`uge-ext init --template react`）。
サーバーは React を持たないので、エントリ（`index.ts`）とルールでは React・`.tsx` を import しません（ビルダーはサーバー向けのビルドで `.tsx` / `.jsx` を空にします）。
React の盤面にはホストの Vue（i18n・Vuetify）は渡らないので、文言は `useBoardI18n()`、見た目は自前の CSS（クラスに接頭辞を付ける）で書きます。

`ui/GameUI.ts` は Vue を型としてだけ参照し、`vueBoard` も Vue 部分を遅延ロードするので、拡張機能のエントリ（`defineGameExtension`）はバックエンドから読み込んでも Vue を実行しません。
エントリでは `@engine/sdk/ui/GameUI` から import してください（`@engine/sdk/vue` / `@engine/sdk/react` はエントリから import しない）。
再生（Web Audio ドライバ・共通音）や対局画面の枠はホスト（`apps/frontend`）の実装で、SDK には入っていません。

実装（`UniversalEngine`、Provably Fair RNG、マスク処理、リプレイ）は [`@engine/shared`](../shared/README.md) にあり、`UniversalEngine` は `IGameEngine` を実装しています。

## ゲームを書く

```ts
import { z } from "zod";
import {
  defineGame,
  requireRng,
  type BaseGameAction,
  type BaseGameState,
  type GameRuleset,
} from "@engine/sdk";

interface DiceState extends BaseGameState {
  rolls: Record<string, number>;
}
type DiceAction = BaseGameAction & { type: "ROLL" };

export const DiceRuleset: GameRuleset<DiceState, DiceAction> = {
  actionSchema: z.object({ type: z.literal("ROLL") }),
  getInitialState: () => ({ status: "WAITING", players: { "1": null, "2": null }, rolls: {} }),
  isValidAction: (s, a) => s.status === "PLAYING" && !!a.playerId && !(a.playerId in s.rolls),
  reduce: (s, a, rng) => ({
    ...s,
    rolls: { ...s.rolls, [a.playerId!]: requireRng(rng).nextInt(1, 6) },
  }),
  checkWinCondition: (s) => ({ isFinished: Object.keys(s.rolls).length === 2 }),
  getLegalActions: (s, id) =>
    s.status === "PLAYING" && !(id in s.rolls) ? [{ type: "ROLL" }] : [],
};

export default defineGame({
  type: "dice_duel",
  version: "1.0.0",
  name: "Dice Duel",
  ruleset: DiceRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "サイコロを 1 回ずつ振る",
  emoji: "🎲",
});
```

守ること（詳細は [extensions/README.md](../../extensions/README.md)）:

- `reduce` は純粋関数。state は開発・テスト時に deepFreeze される。
- 乱数は `requireRng(rng)` 経由だけ（`Math.random` は使わない）。rng を一切使わないゲームは `usesRng: false`。確率・一様な選択・シャッフル・重み付きの抽選は自分で書かず `rngHelpers.ts` の部品（`chance` / `pickOne` / `sample` / `takeRandom` / `shuffled` / `createWeightedTable` など）を使う。
- 秘匿情報（手札・山札・正解）は `createSecret()` で包む。包んでいない項目は観戦者を含む全員に届く。
- `actionSchema` を書く（`playerId` / `timestamp` は含めない）。`getLegalActions` の全手がスキーマを通ること。
- 着席・開始・離席・時間切れはエンジンの組み込みアクション（`BuiltinAction`）が扱う。
- 状態・アクションの形や遷移を変えたら `version` のメジャーを上げる（記録済みの部屋・リプレイは、その版を読み込んでいるホストでだけ復元・再生される。拡張機能の更新では古い版がホストに残る）。
- 任意で `explainInvalidAction(state, action)` を書くと、拒否した手の理由（`{ code, params? }`。文言は `rejections.<code>`）がプレイヤーに出る。ヘルプ（図解・チュートリアル・用語集など）は [extensions/README.md](../../extensions/README.md) の「ヘルプの書き方」。

## ターン・フェーズのヘルパー（`defineFlowRuleset`）

手番の回し方（席順・一巡したら次のフェーズ・同時手番）を毎回 `reduce` に書く代わりに、設定として書けます。
`defineFlowRuleset(config)` は**普通の `GameRuleset` を返すだけ**で、エンジン・サーバーからは他のゲームと区別がつきません。
ヘルパーが受け持つのは `activePlayers`・手番の順番・フェーズの切り替え・開始（組み込みの `START`）で、作者は手ごとに
「合法か（`isValid`）」と「状態がどう変わるか（`apply`）」だけを書きます。

```ts
import { z } from "zod";
import { TurnOrder, defineFlowRuleset, type FlowState } from "@engine/sdk";

interface DraftState extends FlowState {
  pool: number[];
  hands: Record<string, number[]>;
  bids: Record<string, number>;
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
    hands: {},
    bids: {},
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

- 状態の `flow`（`FlowContext`）に、フェーズ・何番目の手番か・手番の順番（`playOrder`）・今の手番の人・この手番で指した数が入る（全員に見える）。
- **手番の終わり**: `turn.maxMoves` に達した / `turn.endIf` が true / 手の中で `ctx.events.endTurn()`。同時手番（`active: "all"` / `"others"`）では指し終えた人から手番を外し、全員そろうと手番が終わる（`maxMoves` の既定は 1）。
- **フェーズの終わり**: `phase.endIf` が true / `ctx.events.endPhase()` / `ctx.events.setPhase(name)` / 手番の順番の `next` が `undefined`（`TurnOrder.ONCE` の一巡）/ 全員が `turn.skip` で飛ばされた。次は `phase.next`（無ければ同じフェーズを始め直す）。
- 手番の順番は `TurnOrder.DEFAULT`（席順に続きから）・`RESET`（フェーズごとに先頭から）・`ONCE`（一巡でフェーズを終える）か、`{ first, next }` を自分で書く。
- 開始は組み込みの `START`（ヘルパーが作るルールセットは `ownsStart: true` なので、席がそろわない START をエンジンが組み込みで開始することはない）。着席が `minPlayers`（既定は全席）にそろうと受け付け、`onStart` → 最初のフェーズの `onBegin` → 最初の手番の `onBegin` の順に呼ぶ。`minPlayers` は `GameDefinition.minPlayers` と合わせる。
- `getLegalActions` は各手の `enumerate` の候補を手番・フェーズ・`isValid` で絞ったもの。`enumerate` を書かない手は AI・ヒントの候補に入らない。`anytime: true` の手（投了など）は手番でなくても指せ、手数に数えない。`checkWinCondition` が決着を返した手の後は手番を進めない。
- **設定の誤りは呼んだ時点で分かる**: `defineFlowRuleset` は設定を検査し、存在しないフェーズ名・関数でない `apply`・不正な `turn` の値・手番の人が指せる手も `endIf` も無いフェーズ（対局が止まる）をまとめて `FlowConfigError`（`problems`）で投げます。拡張機能を読み込んだ時点で落ちるので、`uge-ext build` / `dev` / テストで気づけます。関数で書いた `next` / `setPhase()` が返した名前は実行時に確かめ、どこから来た名前かを例外に添えます。
- 今あるゲームはこのヘルパーを使っていません（状態の形が変わるので、移すならルールのメジャーを上げる）。新しいゲームから使ってください。

## 部屋の持ち時間（`turnClock`）と非同期対局

部屋を作るとき、ホストはエンジンに 1 手あたりの持ち時間を渡せます（`UniversalEngineOptions.turnClock`）。エンジンは状態の
`turnClock`（`TurnClock`）に記録し、**手番に新しいプレイヤーが加わるたびに** `deadline = アクションの timestamp + limitMs` に引き直します
（同じプレイヤーが続けて指す間・同時手番で誰かが指し終えたときは延ばしません）。締切を過ぎるとホストが組み込みの `TIMEOUT` を送り、
ルールセットの `getTimeoutAction` → `RESIGN` → 強制終了の順に解決されます。締切は timestamp から決まるので、リプレイでも同じ値になります。

ルールセットは `turnClock` を書きません。ルールセット自身の締切（`turnDeadline`）と部屋の持ち時間の両方があるときは早い方が効くので、
締切を読む側（画面・ホスト）は `effectiveDeadline(state)` を使います。`turnClock.async` が true の部屋は**非同期対局**（1 手 N 日。
ホストは誰も居なくても部屋を消さず、手番が回ってきたプレイヤーに通知する。`apps/backend/README.md` の「非同期対局」）です。

## 配布（`@takumi-mr/uge-sdk`）

`bun run sdk:build` で `packages/sdk/dist/` に公開用のパッケージを作ります（`scripts/build.ts`）。
版ごとの変更は [CHANGELOG.md](./CHANGELOG.md) に書きます（公開するパッケージにも入ります。版を上げたら節を足す）。

- `tsc`（`tsconfig.build.json`）で `.js` と `.d.ts` を出し、パッケージ内の import（`@engine/sdk/...`）を相対パスに書き換えます。テスト・雛形・スクリプトは含めません。
- `exports` は `SDK_PUBLIC_ENTRIES`（`extension/bundle.ts` の `SHARED_MODULE_IDS` のうち SDK のもの＝ホストが共有モジュールとして提供するエントリ）だけです。それ以外を import したバンドルはホストで動かないので、外からは import できないようにしています。
- 作者は `@takumi-mr/uge-sdk/...` から import し、ビルダーが共有モジュールの ID（`@engine/sdk/...`）に書き換えます（`toSharedModuleId`）。どちらの名前で書いたバンドルも同じホストで動きます。
- **バージョン**: `package.json` の `version` と `SDK_VERSION` は一致させます（テストで確認）。公開した版は作者との互換性の約束です（ホストは `isSdkCompatible` で「メジャーが同じで、ホストの方が新しいか同じ」バンドルだけを読みます。0.x の間はマイナーまで同じ）。新しい SDK は、その SDK を持つホストを配備してから公開します。
- 公開は GitHub Actions（`.github/workflows/publish-packages.yml`）: `package.json` の `version` と `SDK_VERSION` を上げて main にマージし、
  `git tag sdk-v<version> && git push origin sdk-v<version>`。テスト → ビルド → タグと版の一致・未公開の確認 → `npm publish` を行う。
  Actions の画面から手動実行（dry-run も可）でき、SDK を変える PR では dry-run が走る。
  手元から公開するなら `bun run sdk:build && npm publish ./packages/sdk/dist`（`~/.npmrc` に `write:packages` のトークン）。
- 作者向けの説明は `README.npm.md`（公開パッケージの README になる）。ライセンスは `LICENSE`（MIT、SDK だけ）。

## 依存のルール

- `@engine/sdk` は他のワークスペース（`@engine/shared` / `@engine/backend` / フロント）に依存しない（eslint の `no-restricted-imports` で強制）。コアは Vue・`@engine/sdk/ui` にも依存せず、Vue を使えるのは `ui/` だけ。
- `ui/` は UI フレームワークに依存しない（`ui/session.ts` は Vue 版と React 版の共通の中身。`ui/GameUI.ts` の `vueBoard` は `@engine/sdk/vue` を遅延ロードし、Vue は型としてだけ参照する）。`vue/` は Vue と `ui/` などのフレームワークに依存しないファイルだけに、`react/` は React とそれらだけに依存する（どれも eslint で強制）。
- 拡張機能（`extensions/*` と `templates/`）は `@engine/sdk` / `@engine/sdk/ui` とホストの共有依存だけに依存する（エンジン実装・ホストの `@/…` を import しない。テストは除く）。
