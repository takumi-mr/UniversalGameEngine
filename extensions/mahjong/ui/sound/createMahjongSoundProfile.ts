// extensions/mahjong/ui/sound/createMahjongSoundProfile.ts
//
// リーチ麻雀のサウンド定義。1 局戦（mahjong）と半荘戦（mahjong_match、局を SUBGAME_ACTION で包む）で共有する。
// 音の判定はアクション種別が主で、アクションからは分からない結果（流局）だけ状態差分で拾う。
import type { MahjongAction, MahjongState } from "@engine/ext-mahjong/rules/MahjongRuleset";
import type { SoundAssetDef, BgmDef, SoundContext, SoundCue, SoundCues } from "@engine/sdk/ui";
import { bundledSounds, soundUrl } from "@engine/ext-mahjong/ui/assets";

// 音源は拡張機能の ui/assets/sounds/（ファイル名は同じディレクトリの README.md）
export const mahjongSounds: Record<string, SoundAssetDef> = bundledSounds({
  deal: { src: soundUrl("deal"), cooldownMs: 500 },
  discard: { src: soundUrl("discard"), cooldownMs: 40 },
  riichi: { src: soundUrl("riichi") },
  chi: { src: soundUrl("chi") },
  pon: { src: soundUrl("pon") },
  kan: { src: soundUrl("kan") },
  tsumo: { src: soundUrl("tsumo") },
  ron: { src: soundUrl("ron") },
  ryukyoku: { src: soundUrl("ryukyoku") },
});

export const mahjongBgm: Record<string, BgmDef> = bundledSounds({
  main: { src: soundUrl("bgm_main"), loop: true },
});

/** 1 局分のアクションから鳴らす音 */
export function mahjongActionCues(action: MahjongAction): SoundCues {
  switch (action.type) {
    case "DISCARD":
      return "discard";
    case "RIICHI":
      // 立直宣言 → 少し遅れて打牌音
      return ["riichi", { key: "discard", delayMs: 120 }];
    case "CALL":
      return action.meldType === "CHI" ? "chi" : action.meldType === "PON" ? "pon" : "kan";
    case "ANKAN":
    case "KAKAN":
      return "kan";
    case "TSUMO":
      return "tsumo";
    case "RON":
      return "ron";
    case "KYUUSHU_KYUUHAI":
      return "ryukyoku";
    default:
      return;
  }
}

/** 1 局分の状態差分から鳴らす音（アクションからは分からない流局） */
export function mahjongStateCues(prev: MahjongState, next: MahjongState): SoundCues {
  const cues: SoundCue[] = [];
  if (!prev.result && next.result && next.result.type !== "WIN") cues.push("ryukyoku");
  return cues;
}

export function mahjongBgmFor(state: MahjongState, ctx: SoundContext): string | null {
  if (ctx.mode !== "live") return null;
  return state.phase === "PLAYING" || state.phase === "INTERRUPTING" ? "main" : null;
}
