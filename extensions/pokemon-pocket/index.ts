// @engine/ext-pokemon-pocket のエントリ。含むゲーム（ルール + 画面）の一覧を default export する。
// ホストはこれをゲームレジストリに登録する。画面・効果音は遅延ロードなので、バックエンドが読んでも Vue は実行されない。
import { defineGameExtension, type AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { PokemonPocketRuleset } from "@engine/ext-pokemon-pocket/rules/PokemonPocketRuleset";

const pokemonPocketExtension = defineGameExtension({
  type: "pokemon_pocket",
  version: "1.0.0",
  name: "Pokémon TCG Pocket",
  ruleset: new PokemonPocketRuleset(),
  minPlayers: 2,
  maxPlayers: 2,
  description:
    "Pokémon Trading Card Game Pocketのルールをベースにしたカードゲームです。3ポイント先取で勝利！",
  emoji: "🃏",
  rules:
    "エネルギーゾーンから毎ターンエネルギーをつけ、ポケモンを育てて戦います。相手のポケモンをきぜつさせて3ポイント獲得すると勝利です。",
});

// 型ごとに State / Action が異なるゲームを 1 つの配列に入れるため、ここで型を消す
export default [pokemonPocketExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
