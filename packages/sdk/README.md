# @engine/sdk — Universal Game Engine SDK

エンジンに追加するゲーム（拡張機能）と、エンジン本体・ホストの画面との**契約**だけを収めたパッケージです。2 層に分かれています。

- **`@engine/sdk`（コア）**: ルールセットとエンジンの契約。実行時の依存はありません（zod も不要。`actionSchema` は `safeParse` を持つ構造的な型）。バックエンドとルールセットはここだけを使います。
- **`@engine/sdk/prediction`**: クライアント側予測 `PredictiveEngine`（自分の入力をローカルに即時適用し、サーバー確定状態に巻き戻して未確認の入力を再適用する。ローカルのエンジンは `IGameEngine` で受け取るので、画面ではホストの `useGameHost().createLocalEngine(ruleset)` を渡す）と、ロールバック方式のネットコード向けの入力予測（`InputPredictor` の契約、既定の予測器 `HoldLastInputPredictor`、成績の物差し `PredictionStats`、オフライン評価 `evaluatePredictor`）。依存なし。詳しくは [prediction/README.md](./prediction/README.md)。
- **`@engine/sdk/ui`**: ゲーム画面（盤面・効果音）の契約と、ルールと画面をまとめた拡張機能の定義。盤面の契約（`GameBoard` の `mount(el, ctx)`）はフレームワーク非依存で、Vue で書くための道具（`defineVueBoard` / `useGameSession` など）も含むので `vue` を optional な peerDependency として要求します。

ルール・画面・効果音をまとめた拡張機能の雛形は [`templates/game-extension/`](./templates/game-extension/README.md) にあります。新しいゲームはここをコピーして始めます。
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
| [`IAITensorAdapter.ts`](./IAITensorAdapter.ts)               | `IAITensorAdapter` — 状態 ⇄ テンソル・行動 ID の変換（強化学習・gRPC の外部ボット用。任意）。`GameDefinition.tensorAdapter` に付けると、ホストが `aiTensorRegistry` に登録する                                                                                                                                              | ゲーム作者・AI                       |
| [`rulesVersion.ts`](./rulesVersion.ts)                       | `isRulesVersionCompatible` / `parseRulesVersion` / `LEGACY_RULES_VERSION` — ルールのバージョン（semver）の互換判定（メジャーが同じなら互換。0.x はマイナー）                                                                                                                                                                | ホスト                               |
| [`options.ts`](./options.ts)                                 | `OptionValidator` / `CreateOptionsSchema` と `integerOption` / `numberOption` / `booleanOption` / `booleanOptionWith` / `oneOfOption` / `stringOption` / `withOptionField` — 部屋作成時の options の検証と、部屋作成画面の入力欄の形（`CreateOptionField`）。`applyCreateOptionsSchema` / `visibleCreateOptions` はホスト用 | ゲーム作者・ホスト                   |
| [`subGame.ts`](./subGame.ts)                                 | `resolveSubGame` / `setSubGameResolver` — 他のゲームを種目として遊ぶメタ系（Decathlon）がホストのレジストリからゲームを引く窓口                                                                                                                                                                                             | ゲーム作者・ホスト                   |
| [`validateClientAction.ts`](./validateClientAction.ts)       | クライアント由来のアクションの構造検査 + actionSchema（ホストが適用前に通す。メタ系は種目のアクションの検証にも使う）                                                                                                                                                                                                       | ホスト・メタ系のゲーム               |
| [`IAIStateDeterminizer.ts`](./IAIStateDeterminizer.ts)       | 不完全情報ゲームの決定化（入力はマスク済みの状態、出力は `Secret` を包み直した完全な状態）。`GameDefinition.determinizer` に付けると、ホストの探索 AI が相手の手札などを覗かずに読む（任意）                                                                                                                                | ゲーム作者・AI                       |
| [`helpers/ScenarioEngine.ts`](./helpers/ScenarioEngine.ts)   | 分岐シナリオの評価器（複数のゲームが使う純粋な部品。バレルには含めない）                                                                                                                                                                                                                                                    | ゲーム作者                           |
| [`extension/bundle.ts`](./extension/bundle.ts)               | ビルド済みの拡張機能（バンドル）とホストの契約: `ExtensionManifest` / `parseExtensionManifest`、`SDK_VERSION` / `isSdkCompatible`、共有モジュール（`SHARED_MODULE_IDS` / `SHARED_MODULES_GLOBAL`）。バレルには含めない                                                                                                      | ホスト・ビルダー                     |
| [`extension/loader.ts`](./extension/loader.ts)               | `loadExtensionBundle` / `extensionsFromEntry` — バンドルを読み込んで検査する（manifest・SDK の互換・エントリの中身）。ホストとビルダーが共通で使う（公開エントリではない）                                                                                                                                                  | ホスト・ビルダー                     |
| [`extension/sharedModules.ts`](./extension/sharedModules.ts) | `installSharedModules` / `SharedModuleLoaders` — バンドルに共有モジュールを渡す窓口（`globalThis.__UGE_SHARED__`）。渡す中身は読み込む側が決める（公開エントリではない）                                                                                                                                                    | ホスト・ビルダー                     |
| [`GameEngine.ts`](./GameEngine.ts)                           | `IGameEngine`（エンジンの公開インターフェース）、`DispatchOptions`、`EngineReplayData`、`ClientActionResult`                                                                                                                                                                                                                | ホスト（サーバー・クライアント・AI） |

### `@engine/sdk/ui`

| モジュール                                             | 内容                                                                                                                                                                                                                                                                                                                                 | 主な利用者                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| [`ui/board.ts`](./ui/board.ts)                         | 盤面の契約（フレームワーク非依存）: `GameBoard`（`mount(el, ctx)` → `MountedBoard { update, unmount }`）/ `BoardContext`（`props` / `send` / `host` / `integrations`）/ `GameBoardProps` / `GameHost` / `defineGameBoard`                                                                                                            | ゲーム作者・フロントのホスト |
| [`ui/vueBoard.ts`](./ui/vueBoard.ts)                   | `defineVueBoard(Component)` — Vue の盤面コンポーネントを `GameBoard` に包む（`ctx.integrations.vue` のホストの appContext の下に render）                                                                                                                                                                                            | ゲーム作者・フロントのホスト |
| [`ui/GameUI.ts`](./ui/GameUI.ts)                       | `GameUIDefinition`（カテゴリ・盤面 `board`・効果音・文言 `messages`・部屋作成前のフック `prepareCreateOptions`）/ `defineGameUI`、`vueBoard(() => import("./X.vue"))`（エントリ用。Vue を遅延ロードする）、`GameBoardEmits`（Vue の盤面のイベント）、`GameExtension` / `AnyGameExtension` / `defineGameExtension` / `getExtensionUI` | ゲーム作者・フロントのホスト |
| [`ui/useGameSession.ts`](./ui/useGameSession.ts)       | `useGameSession(props, emit, ruleset)` — `isPlayer` / `isMyTurn` / `legalActions` / `can` / `send`、ヒント・ヘルプのおすすめの手 `hint` / `isHint`                                                                                                                                                                                   | ゲーム作者                   |
| [`ui/help.ts`](./ui/help.ts)                           | ヘルプの契約: `GameHelp`（`ui.help`: 図解 `diagrams`・チュートリアル `tutorials`・部屋ごとのルール `roomRules`・ヒント `hints`・章のアイコン `icons`）/ `HelpScene` / `HelpTutorial` / `TutorialStep` / `HELP_VIEWER_ID`。文言の形は冒頭のコメント（`@engine/sdk/ui/GameUI` からも import できる）                                   | ゲーム作者・フロントのホスト |
| [`ui/helpMarkdown.ts`](./ui/helpMarkdown.ts)           | ヘルプの本文の Markdown のサブセットの構文解析（`parseHelpMarkdown`。HTML を解釈しない構文木を返す）・参照（`::board` / `[[用語]]`）の収集                                                                                                                                                                                           | フロントのホスト・ビルダー   |
| [`ui/useSelectAndMove.ts`](./ui/useSelectAndMove.ts)   | 「駒を選ぶ → 移動先を選ぶ」の状態機械（合法手だけから判定）                                                                                                                                                                                                                                                                          | ゲーム作者                   |
| [`ui/gameHost.ts`](./ui/gameHost.ts)                   | `useGameHost()` / `provideGameHost()` — Vue の盤面からホストのサービス（`GameHost` の `createLocalEngine(ruleset)`: サーバーと同じ仕組みでルールを動かすローカルのエンジン）を取り出す。フレームワークを使わない盤面は `ctx.host`                                                                                                    | ゲーム作者・フロントのホスト |
| [`ui/revealed.ts`](./ui/revealed.ts)                   | `revealed(secret)` — サーバーから届いた（展開済みの）`Secret<T>` を読む                                                                                                                                                                                                                                                              | ゲーム作者                   |
| [`ui/three/BaseThreeUI.ts`](./ui/three/BaseThreeUI.ts) | Three.js の盤面の共通基盤（`three` は optional peer。バレルに含めない）                                                                                                                                                                                                                                                              | ゲーム作者                   |
| [`ui/sound.ts`](./ui/sound.ts)                         | `GameSoundProfile` / `defineSoundProfile`（効果音・BGM の定義）、`normalizeCues`                                                                                                                                                                                                                                                     | ゲーム作者・フロントのホスト |

`ui/GameUI.ts` は Vue を型としてだけ参照し、`vueBoard` も Vue 部分を遅延ロードするので、拡張機能のエントリ（`defineGameExtension`）はバックエンドから読み込んでも Vue を実行しません。
エントリでは `@engine/sdk/ui`（バレル。`useGameSession` などの実行時コードを含む）ではなく `@engine/sdk/ui/GameUI` から import してください。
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
- 乱数は `requireRng(rng)` 経由だけ（`Math.random` は使わない）。rng を一切使わないゲームは `usesRng: false`。
- 秘匿情報（手札・山札・正解）は `createSecret()` で包む。包んでいない項目は観戦者を含む全員に届く。
- `actionSchema` を書く（`playerId` / `timestamp` は含めない）。`getLegalActions` の全手がスキーマを通ること。
- 着席・開始・離席・時間切れはエンジンの組み込みアクション（`BuiltinAction`）が扱う。
- 状態・アクションの形や遷移を変えたら `version` のメジャーを上げる（記録済みの部屋・リプレイは、その版を読み込んでいるホストでだけ復元・再生される。拡張機能の更新では古い版がホストに残る）。
- 任意で `explainInvalidAction(state, action)` を書くと、拒否した手の理由（`{ code, params? }`。文言は `rejections.<code>`）がプレイヤーに出る。ヘルプ（図解・チュートリアル・用語集など）は [extensions/README.md](../../extensions/README.md) の「ヘルプの書き方」。

## 配布（`@takumi-mr/uge-sdk`）

`bun run sdk:build` で `packages/sdk/dist/` に公開用のパッケージを作ります（`scripts/build.ts`）。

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
- 拡張機能（`extensions/*` と `templates/`）は `@engine/sdk` / `@engine/sdk/ui` とホストの共有依存だけに依存する（エンジン実装・ホストの `@/…` を import しない。テストは除く）。
