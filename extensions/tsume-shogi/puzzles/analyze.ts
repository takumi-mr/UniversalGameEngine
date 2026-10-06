// extensions/tsume-shogi/puzzles/analyze.ts
//
// 問題の検査: ちょうど N 手で詰み、攻め方の正解が毎手 1 つだけ（余詰なし）、玉方は最長に逃げ、
// 詰め上がりで攻め方の持ち駒が余らない。問題を作るスクリプト（generateStages.ts）とテスト（stages.test.ts）が使う。
import {
  applyMove,
  checkingMoves,
  legalMoves,
  remainingPieces,
  type Move,
  type Position,
} from "@engine/ext-tsume-shogi/rules/board";
import { MateSolver } from "@engine/ext-tsume-shogi/rules/solver";
import { formatUsiMove, parseSfen } from "@engine/ext-tsume-shogi/rules/notation";

export interface Analysis {
  /** 最短で何手で詰むか（攻め方・玉方の両方を数える）。詰まなければ Infinity */
  moves: number;
  /** 作意（USI）。詰まなければ空 */
  solution: string[];
  /** 攻め方の正解が毎手 1 つだけか（成・不成だけの違いは同じ手とみなす） */
  unique: boolean;
  /** 詰め上がりで攻め方の持ち駒が余らないか */
  noLeftover: boolean;
  /** 玉方の応手に合駒（打つ手）があるか */
  hasInterposition: boolean;
  /** 初手で王手できる手の数（候補の多さ = 手ごわさの目安） */
  firstChecks: number;
  /** 攻め方の手のうち、相手の駒が利いているマスへ捨てる手の数 */
  sacrifices: number;
  /** 調べた局面の数 */
  visited: number;
  /** 上限まで調べて打ち切ったか */
  exhausted: boolean;
}

export function positionOf(sfen: string): Position {
  const { board, hand } = parseSfen(sfen);
  return { board, hands: { 1: hand, "-1": remainingPieces(board, hand) }, turn: 1 };
}

/** 成・不成だけが違う手を 1 つにまとめる（成るほうを残す） */
function distinct(moves: Move[]): Move[] {
  const seen = new Map<string, Move>();
  for (const m of moves) {
    const key = `${m.from}-${m.to}-${m.piece}`;
    if (!seen.has(key) || m.promote) seen.set(key, m);
  }
  return [...seen.values()];
}

/** 攻め方の手が、玉方の駒の利いているマスへ行く（取られ得る）か */
function isSacrifice(pos: Position, move: Move): boolean {
  const next = applyMove(pos, move);
  return legalMoves(next).some((reply) => reply.to === move.to && reply.from !== undefined);
}

/** 問題を調べる。maxMoves 手（奇数）より長い詰みは探さない */
export function analyze(sfen: string, maxMoves: number, budget = 2_000_000): Analysis {
  const solver = new MateSolver(budget);
  let pos = positionOf(sfen);
  const maxK = (maxMoves + 1) / 2;
  const length = solver.mateLength(pos, maxK);
  const result: Analysis = {
    moves: length === Infinity ? Infinity : length * 2 - 1,
    solution: [],
    unique: true,
    noLeftover: false,
    hasInterposition: false,
    firstChecks: checkingMoves(pos).length,
    sacrifices: 0,
    visited: 0,
    exhausted: false,
  };
  if (length !== Infinity) {
    for (let k = length; k >= 1; k--) {
      const mating = distinct(solver.matingMoves(pos, k));
      if (mating.length !== 1) result.unique = false;
      const attack = mating[0]!;
      if (isSacrifice(pos, attack)) result.sacrifices++;
      result.solution.push(formatUsiMove(attack));
      pos = applyMove(pos, attack);
      const defense = solver.bestDefense(pos, k - 1);
      if (!defense) break;
      if (defense.move.from === undefined) result.hasInterposition = true;
      result.solution.push(formatUsiMove(defense.move));
      pos = applyMove(pos, defense.move);
    }
    result.noLeftover = pos.hands[1].every((n) => n === 0);
  }
  result.visited = solver.visited;
  result.exhausted = solver.exhausted;
  return result;
}
