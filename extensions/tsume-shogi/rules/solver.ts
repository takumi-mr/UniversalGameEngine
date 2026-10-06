// extensions/tsume-shogi/rules/solver.ts
//
// 詰みの探索。攻め方は王手だけを指し、玉方はどの応手でも逃れられなければ詰み（AND/OR 木を深さを決めて読む）。
// 深さは「攻め方の手数」で数える（3 手詰 = 攻め方 2 手）。調べた局面は表に覚えて、同じ局面を読み直さない。
//
// 玉方の応手は「いちばん長く逃げられる手」（詰将棋の約束）。同じ長さなら盤上の駒を動かす手を、合駒（打つ手）より先に選ぶ。
// 探索には調べる局面の数の上限（budget）があり、超えたら「この深さでは詰まない」として打ち切る（決定論的）。
import {
  applyMove,
  checkingMoves,
  legalMoves,
  positionKey,
  type Move,
  type Position,
} from "@engine/ext-tsume-shogi/rules/board";

/** 既定の、調べる局面の数の上限 */
export const DEFAULT_BUDGET = 200_000;

interface Entry {
  /** この手数以内なら詰むと分かっている（いちばん小さいもの） */
  mate: number;
  /** この手数以内では詰まないと分かっている（いちばん大きいもの） */
  noMate: number;
}

export class MateSolver {
  private readonly table = new Map<string, Entry>();
  private nodes = 0;
  /** 上限を超えて打ち切ったことがあるか（打ち切った結果は表に残さない） */
  exhausted = false;

  private readonly budget: number;

  constructor(budget: number = DEFAULT_BUDGET) {
    this.budget = budget;
  }

  /** 調べた局面の数 */
  get visited() {
    return this.nodes;
  }

  /** 攻め方の手番の局面で、攻め方 k 手以内に詰ませられるか */
  canMate(pos: Position, k: number): boolean {
    if (k <= 0) return false;
    const key = positionKey(pos);
    const entry = this.table.get(key);
    if (entry && entry.mate <= k) return true;
    if (entry && entry.noMate >= k) return false;
    if (++this.nodes > this.budget) {
      this.exhausted = true;
      return false;
    }
    const wasExhausted = this.exhausted;
    let result = false;
    for (const move of checkingMoves(pos)) {
      if (this.mates(applyMove(pos, move), k)) {
        result = true;
        break;
      }
    }
    const next = entry ?? { mate: Infinity, noMate: 0 };
    if (result) next.mate = Math.min(next.mate, k);
    else if (this.exhausted === wasExhausted) next.noMate = Math.max(next.noMate, k);
    this.table.set(key, next);
    return result;
  }

  /** 攻め方が王手した直後（玉方の手番）で、攻め方があと k - 1 手以内に詰ませられるか（応手が無ければ詰み） */
  mates(pos: Position, k: number): boolean {
    const replies = legalMoves(pos);
    if (replies.length === 0) return true;
    if (k <= 1) return false;
    return replies.every((reply) => this.canMate(applyMove(pos, reply), k - 1));
  }

  /** 攻め方の手番で、最短で何手（攻め方の手数）で詰むか。maxK 手以内に詰まなければ Infinity */
  mateLength(pos: Position, maxK: number): number {
    for (let k = 1; k <= maxK; k++) if (this.canMate(pos, k)) return k;
    return Infinity;
  }

  /** 攻め方 k 手以内に詰ませる、攻め方の手（盤上の順） */
  matingMoves(pos: Position, k: number): Move[] {
    return checkingMoves(pos).filter((move) => this.mates(applyMove(pos, move), k));
  }

  /** 最短で詰ませる手（maxK 手以内に詰まなければ undefined） */
  bestAttack(pos: Position, maxK: number): { move: Move; length: number } | undefined {
    for (let k = 1; k <= maxK; k++) {
      const [move] = this.matingMoves(pos, k);
      if (move) return { move, length: k };
    }
    return undefined;
  }

  /**
   * 玉方の手番（王手されている）で、いちばん長く逃げられる応手。応手が無ければ undefined（詰み）。
   * length はその応手の後、攻め方が詰ませるのにかかる手数（k 手以内に詰まなければ Infinity）
   */
  bestDefense(pos: Position, k: number): { move: Move; length: number } | undefined {
    let best: { move: Move; length: number } | undefined;
    for (const move of legalMoves(pos)) {
      const length = this.mateLength(applyMove(pos, move), k);
      const better =
        !best ||
        length > best.length ||
        (length === best.length && best.move.from === undefined && move.from !== undefined);
      if (better) best = { move, length };
      if (length === Infinity && move.from !== undefined) break;
    }
    return best;
  }
}
