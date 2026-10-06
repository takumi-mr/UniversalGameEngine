// extensions/tsume-shogi/rules/catalog.ts
//
// 問題集（難易度と問題）の形。ルール（TsumeShogiRuleset）は問題集を受け取って動くだけで、
// どんな難易度・問題があるかは知らない（中身は puzzles/catalog.ts）。

/** 難易度（何手で詰むか） */
export interface TsumeTier {
  id: string;
  /** 詰むまでの手数（攻め方と玉方の両方を数える。奇数） */
  moves: number;
}

/** 用意した問題 */
export interface TsumeStageDef {
  /** 問題集の中で一意 */
  id: string;
  /** 難易度（TsumeTier.id） */
  tier: string;
  /** 局面（盤と攻め方の持ち駒）の SFEN。攻め方が先手で、玉方の持ち駒は残り全部（notation.ts） */
  sfen: string;
  /** 作意（正解の手順）。USI 形式で、玉方の応手も含む。ヒントの手がかりにする（stages.test.ts が確かめる） */
  solution: string[];
}

export interface TsumeCatalog {
  /** やさしい順 */
  tiers: TsumeTier[];
  /** 遊ぶ順 */
  stages: TsumeStageDef[];
}

/** おまかせ問題の id（`random:<難易度>`）。その難易度の問題から 1 つ選び、ときどき左右を入れ替える */
export const RANDOM_PREFIX = "random:";
export const randomStageId = (tierId: string) => `${RANDOM_PREFIX}${tierId}`;
