# @engine/sdk — Universal Game Engine SDK

エンジンに追加するゲーム（拡張機能）と、エンジン本体・ホストの画面との**契約**だけを収めたパッケージです。2 層に分かれています。

- **`@engine/sdk`（コア）**: ルールセットとエンジンの契約。実行時の依存はありません（zod も不要。`actionSchema` は `safeParse` を持つ構造的な型）。バックエンドとルールセットはここだけを使います。
- **`@engine/sdk/ui`**: ゲーム画面（Vue の盤面コンポーネント・効果音）の契約と、ルールと画面をまとめた拡張機能の定義。`vue` を optional な peerDependency として要求します。

ルール・画面・効果音をまとめた拡張機能の雛形は [`templates/game-extension/`](./templates/game-extension/README.md) にあります。新しいゲームはここをコピーして始めます。

> 位置づけ: ゲームエンジンとゲーム定義を切り離すための第一歩。現在はワークスペース内パッケージ（`workspace:*`）で、
> npm 公開などの配布形式は未定です。配布形式が決まるまでは `private: true` のままにしています。

## 公開しているもの

### `@engine/sdk`

| モジュール                                     | 内容                                                                                                                                                                                                                  | 主な利用者                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| [`GameRules.ts`](./GameRules.ts)               | `GameRuleset<TState, TAction, TOptions>`、`BaseGameState` / `BaseGameAction`、`BuiltinAction`、`GameResult`、`Secret<T>` / `createSecret` / `isSecret`、`Masked<T>`、`ActionSchema`、`GameRecord`                     | ゲーム作者                           |
| [`GameDefinition.ts`](./GameDefinition.ts)     | `GameDefinition`（ルールセット + ロビー用メタデータ + 任意の `tensorAdapter`）、`AnyGameDefinition`、`defineGame()`                                                                                                   | ゲーム作者・ゲームレジストリ         |
| [`IGameRNG.ts`](./IGameRNG.ts)                 | 乱数生成器のインターフェース                                                                                                                                                                                          | ゲーム作者                           |
| [`requireRng.ts`](./requireRng.ts)             | `requireRng(rng)` — エンジンが渡す RNG を必須として受け取る                                                                                                                                                           | ゲーム作者                           |
| [`IAITensorAdapter.ts`](./IAITensorAdapter.ts) | `IAITensorAdapter` — 状態 ⇄ テンソル・行動 ID の変換（強化学習・gRPC の外部ボット用。任意）。`GameDefinition.tensorAdapter` に付けられる（gRPC で使われるのは、まだ shared の `aiTensorRegistry` に登録したものだけ） | ゲーム作者・AI                       |
| [`GameEngine.ts`](./GameEngine.ts)             | `IGameEngine`（エンジンの公開インターフェース）、`DispatchOptions`、`EngineReplayData`、`ClientActionResult`                                                                                                          | ホスト（サーバー・クライアント・AI） |

### `@engine/sdk/ui`

| モジュール                                           | 内容                                                                                                                                                                          | 主な利用者                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| [`ui/GameUI.ts`](./ui/GameUI.ts)                     | `GameBoardProps` / `GameBoardEmits`（盤面コンポーネントの props / イベント）、`GameUIDefinition` / `defineGameUI`、`GameExtension` / `defineGameExtension` / `getExtensionUI` | ゲーム作者・フロントのホスト |
| [`ui/useGameSession.ts`](./ui/useGameSession.ts)     | `useGameSession(props, emit, ruleset)` — `isPlayer` / `isMyTurn` / `legalActions` / `can` / `send`                                                                            | ゲーム作者                   |
| [`ui/useSelectAndMove.ts`](./ui/useSelectAndMove.ts) | 「駒を選ぶ → 移動先を選ぶ」の状態機械（合法手だけから判定）                                                                                                                   | ゲーム作者                   |
| [`ui/sound.ts`](./ui/sound.ts)                       | `GameSoundProfile` / `defineSoundProfile`（効果音・BGM の定義）、`normalizeCues`                                                                                              | ゲーム作者・フロントのホスト |

`ui/GameUI.ts` は Vue を型としてだけ参照するので、拡張機能のエントリ（`defineGameExtension`）はバックエンドから読み込んでも Vue を実行しません。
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
  name: "Dice Duel",
  ruleset: DiceRuleset,
  minPlayers: 2,
  maxPlayers: 2,
  description: "サイコロを 1 回ずつ振る",
  emoji: "🎲",
});
```

守ること（詳細は [rules/README.md](../shared/rules/README.md)）:

- `reduce` は純粋関数。state は開発・テスト時に deepFreeze される。
- 乱数は `requireRng(rng)` 経由だけ（`Math.random` は使わない）。rng を一切使わないゲームは `usesRng: false`。
- 秘匿情報（手札・山札・正解）は `createSecret()` で包む。包んでいない項目は観戦者を含む全員に届く。
- `actionSchema` を書く（`playerId` / `timestamp` は含めない）。`getLegalActions` の全手がスキーマを通ること。
- 着席・開始・離席・時間切れはエンジンの組み込みアクション（`BuiltinAction`）が扱う。

## 依存のルール

- `@engine/sdk` は他のワークスペース（`@engine/shared` / `@engine/backend` / フロント）に依存しない（eslint の `no-restricted-imports` で強制）。コアは Vue・`@engine/sdk/ui` にも依存せず、Vue を使えるのは `ui/` だけ。
- 拡張機能（`templates/` を含む）は `@engine/sdk` / `@engine/sdk/ui` だけに依存する（エンジン実装・ホストの `@/…` を import しない）。
- `packages/shared/rules/` のルールセット本体は `UniversalEngine` / `GameRegistry` などエンジン実装に依存しない（同上。テストは除く）。
