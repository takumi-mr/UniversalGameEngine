// extensions/nonogram/puzzles/catalog.ts
//
// 組み込みの問題集。難易度（大きさ・おまかせ問題の塗る割合）と、用意した絵の一覧。
// 問題を足すときは各難易度のファイルに絵を書き、locales の puzzles.<id> に題名を足す
// （catalog.test.ts が、答えが 1 つに決まること・題名があることを確かめる）。
import type { NonogramCatalog } from "@engine/ext-nonogram/rules/catalog";
import { EASY_PUZZLES } from "@engine/ext-nonogram/puzzles/easy";
import { NORMAL_PUZZLES } from "@engine/ext-nonogram/puzzles/normal";
import { HARD_PUZZLES } from "@engine/ext-nonogram/puzzles/hard";
import { EXPERT_PUZZLES } from "@engine/ext-nonogram/puzzles/expert";

export const NONOGRAM_CATALOG: NonogramCatalog = {
  // 塗る割合は、ライン解法で解ける割合と手ごわさの兼ね合い（低いほど推理の段数が増える）
  tiers: [
    { id: "easy", width: 5, height: 5, density: 0.6 },
    { id: "normal", width: 10, height: 10, density: 0.56 },
    { id: "hard", width: 15, height: 15, density: 0.53 },
    { id: "expert", width: 20, height: 20, density: 0.5 },
  ],
  puzzles: [...EASY_PUZZLES, ...NORMAL_PUZZLES, ...HARD_PUZZLES, ...EXPERT_PUZZLES],
};
