// 決定化（任意。隠し情報のあるゲームでは付けるのがおすすめ）。AI（ISMCTS / PIMC）とヒントは相手の手札を見ずに読むため、
// 「見えている情報（自分の手札・場の札・枚数）と矛盾しない」ように見えない札を埋めた状態を何通りも作る。
// 付けないと、隠し情報のある局面の探索系 AI は合法手からランダムに指す（uge-ext check が notes で知らせる）。
//
// 入力は閲覧者の視点でマスクした状態: 見える Secret は中身、見えない Secret は "?" になっている。
// 出力はルールの reduce にそのまま渡せる形にする（Secret の包みを戻す）。uge-ext check が、合法手が同じか・
// マスクし直すと入力に戻るか・reduce が動くかを確かめる。
import { requireRng, shuffled, type IAIStateDeterminizer, type IGameRNG } from "@engine/sdk";
import { fullDeck, handOf, sameCard, secretDeck, secretHand, type ShedState } from "./rules";

export const ShedDeterminizer: IAIStateDeterminizer<ShedState> = {
  determinize(masked: ShedState, viewer: string, rng?: IGameRNG): ShedState {
    const mine = handOf(masked, viewer);
    const seen = [...mine, ...masked.pile];
    // まだ見ていない札（相手の手札と山札のどこかにある）を切り直して、枚数どおりに配り直す
    const unseen = shuffled(
      requireRng(rng, "ShedDeterminizer"),
      fullDeck().filter((card) => !seen.some((s) => sameCard(s, card))),
    );
    const hands: ShedState["hands"] = {};
    for (const playerId of Object.keys(masked.hands)) {
      const cards = playerId === viewer ? mine : unseen.splice(0, masked.handCounts[playerId] ?? 0);
      hands[playerId] = secretHand(cards, playerId);
    }
    return { ...masked, hands, deck: secretDeck(unseen.splice(0, masked.deckCount)) };
  },
};
