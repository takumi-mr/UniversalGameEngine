// extensions/nonogram/rules/catalog.ts
//
// 問題集（難易度と問題）の形。ルール（NonogramRuleset）は問題集を受け取って動くだけで、
// どんな難易度・問題があるかは知らない（中身は puzzles/catalog.ts）。

/** 難易度。おまかせ問題はこの大きさと塗る割合で作る */
export interface NonogramTier {
  id: string;
  width: number;
  height: number;
  /** おまかせ問題の塗るマスの割合（generator.ts） */
  density: number;
}

/** 用意した問題（絵） */
export interface NonogramPuzzleDef {
  /** 問題集の中で一意。文言は puzzles.<id> */
  id: string;
  /** 難易度（NonogramTier.id） */
  tier: string;
  /** 正解の絵。1 行 1 文字列で "#" が塗るマス、"." が塗らないマス */
  picture: string[];
}

export interface NonogramCatalog {
  /** やさしい順 */
  tiers: NonogramTier[];
  puzzles: NonogramPuzzleDef[];
}

/** おまかせ問題の id（`random:<難易度>`） */
export const RANDOM_PREFIX = "random:";
export const randomPuzzleId = (tierId: string) => `${RANDOM_PREFIX}${tierId}`;
