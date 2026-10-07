// extensions/shogi/ui/sound/shogi.ts
//
// 将棋の効果音: 駒を指す・打つと「パチッ」（木の盤を打つ音）。開始・手番・勝敗の音はホストの共通音が鳴らす。
// 音源は ui/assets/sounds/（Kenney の CC0 素材。一覧は同じディレクトリの README.md）
import { defineSoundProfile } from "@engine/sdk/ui";
import type { ShogiAction, ShogiState } from "@engine/ext-shogi/rules/ShogiRuleset";
import placeUrl from "@engine/ext-shogi/ui/assets/sounds/place.ogg?url&no-inline";

export default defineSoundProfile<ShogiState, ShogiAction>({
  se: {
    place: { src: placeUrl, cooldownMs: 40 },
  },
  onAction(action) {
    return action.type === "MOVE" || action.type === "DROP" ? "place" : undefined;
  },
});
