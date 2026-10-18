// 決定化（任意。隠し情報のあるゲームでは付けるのがおすすめ）。AI とヒントは相手の伏せた札を見ずに読むため、
// 「相手の手札にある札」のどれかで埋めた状態を何通りも作る。
//
// 入力は閲覧者の視点でマスクした状態: 自分の伏せた札は数、他の人の伏せた札は "?" になっている。
// 出力はルールの reduce にそのまま渡せる形にする（Secret の包みを戻す）。uge-ext check が、合法手が同じか・
// マスクし直すと入力に戻るか・reduce が動くかを確かめる。
import { createSecret, pickOne, requireRng, type IAIStateDeterminizer } from "@engine/sdk";
import type { UniqueState } from "./rules";

export const UniqueDeterminizer: IAIStateDeterminizer<UniqueState> = {
  determinize(masked, _viewer, rng) {
    const random = requireRng(rng, "UniqueDeterminizer");
    const picks: UniqueState["picks"] = {};
    for (const [playerId, pick] of Object.entries(masked.picks)) {
      const seen: unknown = pick;
      // 見えている（自分の）札はそのまま、見えない札は、その人の手札から 1 枚を選んで埋める
      const card =
        typeof seen === "number" ? seen : pickOne(random, masked.remaining[playerId] ?? [1]);
      picks[playerId] = createSecret(card, [playerId]);
    }
    return { ...masked, picks };
  },
};
