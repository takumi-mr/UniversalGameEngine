// extensions/go/ui/sound/go.ts
//
// 囲碁の効果音: 石を打つと榧の盤を打つ音。開始・手番・終局の音はホストの共通音が鳴らす。
// 音源は ui/assets/sounds/（Kenney の CC0 素材。一覧は同じディレクトリの README.md）
import { defineSoundProfile } from "@engine/sdk/ui";
import type { GoAction, GoState } from "@engine/ext-go/rules/GoRuleset";
import placeUrl from "@engine/ext-go/ui/assets/sounds/place.ogg?url&no-inline";

export default defineSoundProfile<GoState, GoAction>({
  se: {
    place: { src: placeUrl, cooldownMs: 40 },
  },
  onAction(action) {
    return action.type === "PLACE" ? "place" : undefined;
  },
});
