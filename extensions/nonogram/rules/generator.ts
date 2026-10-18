// extensions/nonogram/rules/generator.ts
//
// おまかせ問題（ランダムな模様）の生成。塗るマスを乱数で決め、ライン解法（lineSolver.ts）だけで
// 最後まで解けるもの（= 答えが 1 つで、当て推量が要らない）が出るまで作り直す。
import { EMPTY, FILLED } from "@engine/ext-nonogram/rules/clues";
import { cluesOf } from "@engine/ext-nonogram/rules/clues";
import { solveByLines } from "@engine/ext-nonogram/rules/lineSolver";
import { chance, type IGameRNG } from "@engine/sdk";

export interface RandomPuzzleSpec {
  width: number;
  height: number;
  /** 塗るマスの割合（0〜1）。低いほど決め手が少なく、手ごわくなる */
  density: number;
}

/** 作り直す回数の上限。超えたら塗る割合を上げて（解きやすくして）作り直す */
const ATTEMPTS_PER_DENSITY = 40;

/** 当て推量なしで解ける、ランダムな絵を作る */
export function generateRandomPicture(spec: RandomPuzzleSpec, rng: IGameRNG): string[] {
  const { width, height } = spec;
  // 塗る割合を上げていけば必ずいつかは解ける（全部塗れば自明）
  for (let density = spec.density; ; density = Math.min(1, density + 0.05)) {
    for (let attempt = 0; attempt < ATTEMPTS_PER_DENSITY; attempt++) {
      const picture = Array.from({ length: height }, () =>
        Array.from({ length: width }, () => (chance(rng, density) ? FILLED : EMPTY)).join(""),
      );
      if (solveByLines(cluesOf(picture)).solved) return picture;
    }
    if (density >= 1) return Array.from({ length: height }, () => FILLED.repeat(width));
  }
}
