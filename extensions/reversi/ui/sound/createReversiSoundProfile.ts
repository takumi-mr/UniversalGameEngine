// extensions/reversi/ui/sound/createReversiSoundProfile.ts
//
// リバーシ（2D / 3D）共通のサウンド定義。どちらの状態も scores（色 → 枚数）と currentTurn を持つので、
// 着手アクションの後に「枚数がどう変わったか」で置く音・裏返す音・パスを決める。
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { GameSoundProfile, SoundCue } from "@engine/sdk/ui";
import { bundledSounds, soundUrl } from "@engine/ext-reversi/ui/assets";

/** ReversiState / Reversi3D の GameState に共通する、音の判定に必要な部分 */
export interface ReversiLikeState extends BaseGameState {
  scores: Record<number, number>;
  currentTurn: number;
}

export interface ReversiSoundOptions {
  /** 着手アクションの type（2D: PLACE_PIECE、3D: MOVE） */
  placeActionType: string;
  /**
   * 裏返し音を遅らせる時間（ms）。ReversiUI の裏返しアニメーションは 1 フレーム 0.05 進むので
   * 約 20 フレーム ≒ 330ms。中間あたりで鳴らす
   */
  flipDelayMs?: number;
}

const sumScores = (s: ReversiLikeState) => Object.values(s.scores).reduce((a, b) => a + b, 0);

/** 減った枚数（= 裏返された枚数）。増えた色は数えない */
export function countFlipped(prev: ReversiLikeState, next: ReversiLikeState): number {
  let flipped = 0;
  for (const [color, before] of Object.entries(prev.scores)) {
    const after = next.scores[Number(color)] ?? 0;
    if (after < before) flipped += before - after;
  }
  return flipped;
}

export function createReversiSoundProfile<S extends ReversiLikeState, A extends BaseGameAction>(
  options: ReversiSoundOptions,
): GameSoundProfile<S, A> {
  const { placeActionType, flipDelayMs = 160 } = options;
  return {
    // 音源は拡張機能の ui/assets/sounds/（ファイル名は同じディレクトリの README.md）
    se: bundledSounds({
      place: { src: soundUrl("place"), cooldownMs: 30 },
      flip: { src: soundUrl("flip"), maxPolyphony: 2, cooldownMs: 30 },
      pass: { src: soundUrl("pass") },
    }),
    bgm: bundledSounds({
      main: { src: soundUrl("bgm_main"), loop: true },
    }),
    onAction(action, prev, next) {
      if (action.type !== placeActionType) return;
      const cues: SoundCue[] = [];
      if (sumScores(next) > sumScores(prev)) cues.push("place");
      if (countFlipped(prev, next) > 0) cues.push({ key: "flip", delayMs: flipDelayMs });
      // 着手しても手番が戻ってきた = 相手がパス
      if (next.status === "PLAYING" && next.currentTurn === prev.currentTurn) cues.push("pass");
      return cues;
    },
    bgmFor(state) {
      return state.status === "PLAYING" ? "main" : null;
    },
  };
}
