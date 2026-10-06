// extensions/tsume-shogi/puzzles/intro.ts
//
// 手で作った入門の問題（ヘルプの図解・チュートリアルにも使う）。
import type { TsumeStageDef } from "@engine/ext-tsume-shogi/rules/catalog";

export const INTRO_STAGES: TsumeStageDef[] = [
  {
    // 頭金: 1 一の玉の頭（1 二）に金を打つ。1 三の歩が金を守るので、玉は金を取れない
    id: "intro-1",
    tier: "mate1",
    sfen: "8k/9/8P/9/9/9/9/9/9 G",
    solution: ["G*1b"],
  },
];
