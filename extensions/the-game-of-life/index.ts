// @engine/ext-the-game-of-life のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { TheGameOfLifeRuleset } from "@engine/ext-the-game-of-life/rules/TheGameOfLifeRuleset";

const theGameOfLifeExtension = defineGameExtension({
  type: "the_game_of_life",
  version: "1.0.0",
  name: "The Game of Life",
  ruleset: TheGameOfLifeRuleset,
  minPlayers: 2,
  maxPlayers: 4,
  description:
    "人生をシミュレーションするボードゲーム。就職、結婚、出産を経て、最終的な資産を競います。",
  emoji: "🎲",
  rules:
    "ルーレットを回して進み、止まったマスの指示に従います。給料日のマスを通過すると給料がもらえます。全員がゴールした時点で、最も多くの資産を持っているプレイヤーの勝ちです。",
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [theGameOfLifeExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
