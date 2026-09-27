import type { MahjongAction, MahjongState } from "@engine/ext-mahjong/rules/MahjongRuleset";
import { defineSoundProfile, normalizeCues, type SoundCue } from "@engine/sdk/ui";
import {
  mahjongActionCues,
  mahjongBgm,
  mahjongBgmFor,
  mahjongSounds,
  mahjongStateCues,
} from "@engine/ext-mahjong/ui/sound/createMahjongSoundProfile";

// リーチ麻雀 1 局戦
export default defineSoundProfile<MahjongState, MahjongAction>({
  se: mahjongSounds,
  bgm: mahjongBgm,
  onAction: (action) => mahjongActionCues(action),
  onStateChange(prev, next) {
    const cues: SoundCue[] = [];
    if (prev.status === "WAITING" && next.status === "PLAYING") cues.push("deal");
    cues.push(...normalizeCues(mahjongStateCues(prev, next)));
    return cues;
  },
  bgmFor: mahjongBgmFor,
});
