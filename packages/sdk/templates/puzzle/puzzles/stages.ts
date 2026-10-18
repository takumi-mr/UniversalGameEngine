// ステージ集（やさしい順）。# = 壁、. = 床、o = 石、x = 的、@ = 的の上の石。par は最短の手数。
// ステージを足すときは盤を書いて solver.ts の solve で最短手数を確かめ、par に書く（stages.test.ts が全部を解いて照合する）。
// 段（tier）は画面の見出しになる（文言は index.ts の messages の board.tiers.<tier>）。
import type { SlideStageDef } from "../rules";

export const SLIDE_STAGES: SlideStageDef[] = [
  // 最初の 1 問: 押すと止まるまで滑ることを覚える
  { id: "first", tier: "easy", par: 1, rows: ["#####", "#o.x#", "#####"] },
  { id: "corner", tier: "easy", par: 3, rows: ["#####", "#..o#", "#..x#", "##..#", "#####"] },
  { id: "pillar", tier: "easy", par: 3, rows: ["#####", "#o.##", "#..x#", "#.#.#", "#####"] },
  {
    id: "pair",
    tier: "normal",
    par: 6,
    rows: ["######", "#..x.#", "#..#.#", "#...o#", "#x.o.#", "######"],
  },
  {
    id: "detour",
    tier: "normal",
    par: 7,
    rows: ["######", "#..x.#", "#o#..#", "#x...#", "#.o###", "######"],
  },
  {
    id: "maze",
    tier: "hard",
    par: 9,
    rows: ["#######", "#.x...#", "#.#x..#", "#..##.#", "#....o#", "#.o..##", "#######"],
  },
  {
    id: "long_way",
    tier: "hard",
    par: 11,
    rows: ["#######", "#..##.#", "#x..#.#", "#.xo#.#", "#...#.#", "#.o..##", "#######"],
  },
];
