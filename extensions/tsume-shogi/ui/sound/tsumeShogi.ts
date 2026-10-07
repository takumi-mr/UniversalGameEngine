// extensions/tsume-shogi/ui/sound/tsumeShogi.ts
//
// 詰将棋の効果音: 攻め方が指す・打つと「パチッ」、玉方の応手（自動）が続けば少し遅れてもう一度。
// 開始・解けた（勝ち）の音はホストの共通音が鳴らす。音源は ui/assets/sounds/（Kenney の CC0 素材）
import { defineSoundProfile, type SoundCue } from "@engine/sdk/ui";
import type { TsumeAction, TsumeState } from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import placeUrl from "@engine/ext-tsume-shogi/ui/assets/sounds/place.ogg?url&no-inline";

/** 玉方の応手の音を遅らせる時間（ms） */
const REPLY_DELAY_MS = 350;

export default defineSoundProfile<TsumeState, TsumeAction>({
  se: {
    place: { src: placeUrl, cooldownMs: 40 },
  },
  onAction(action, prev, next) {
    if (action.type !== "MOVE" && action.type !== "DROP") return undefined;
    // 1 回のアクションで攻め方の手と玉方の応手が記録に入る
    const moves = next.record.length - prev.record.length;
    const cues: SoundCue[] = [];
    if (moves >= 1) cues.push("place");
    if (moves >= 2) cues.push({ key: "place", delayMs: REPLY_DELAY_MS });
    return cues;
  },
});
