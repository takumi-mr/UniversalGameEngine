// extensions/nonogram/puzzles/easy.ts
//
// かんたん（5×5）の問題。"#" が塗るマス。どれもライン解法だけで解ける（catalog.test.ts が確かめる）。
import type { NonogramPuzzleDef } from "@engine/ext-nonogram/rules/catalog";

export const EASY_PUZZLES: NonogramPuzzleDef[] = [
  {
    id: "heart",
    tier: "easy",
    // prettier-ignore
    picture: [
      ".#.#.",
      "#####",
      "#####",
      ".###.",
      "..#..",
    ],
  },
  {
    id: "mushroom",
    tier: "easy",
    // prettier-ignore
    picture: [
      ".###.",
      "#####",
      "#.#.#",
      "..#..",
      ".###.",
    ],
  },
  {
    id: "fish",
    tier: "easy",
    // prettier-ignore
    picture: [
      ".##..",
      "###.#",
      "#####",
      "###.#",
      ".##..",
    ],
  },
  {
    id: "umbrella",
    tier: "easy",
    // prettier-ignore
    picture: [
      ".###.",
      "#####",
      "..#..",
      "..#..",
      ".##..",
    ],
  },
  {
    id: "arrow",
    tier: "easy",
    // prettier-ignore
    picture: [
      "..#..",
      ".###.",
      "#.#.#",
      "..#..",
      "..#..",
    ],
  },
  {
    id: "house",
    tier: "easy",
    // prettier-ignore
    picture: [
      "..#..",
      ".###.",
      "#####",
      ".#.#.",
      ".###.",
    ],
  },
];
