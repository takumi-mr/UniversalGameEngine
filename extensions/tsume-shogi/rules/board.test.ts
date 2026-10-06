// extensions/tsume-shogi/rules/board.test.ts
import { describe, expect, test } from "bun:test";
import {
  FU,
  KI,
  OU,
  applyMove,
  checkingMoves,
  isAttacked,
  isInCheck,
  legalMoves,
  remainingPieces,
  type Position,
} from "@engine/ext-tsume-shogi/rules/board";
import { formatUsiMove, parseSfen, parseUsiMove } from "@engine/ext-tsume-shogi/rules/notation";

function pos(sfen: string, turn: 1 | -1 = 1): Position {
  const { board, hand } = parseSfen(sfen);
  return { board, hands: { 1: hand, "-1": remainingPieces(board, hand) }, turn };
}
const usi = (p: Position, f: (p: Position) => ReturnType<typeof legalMoves>) =>
  f(p).map(formatUsiMove).sort();

describe("盤と指し手", () => {
  test("玉方の持ち駒は残り全部", () => {
    const p = pos("8k/9/8P/9/9/9/9/9/9 G");
    expect(p.hands[-1]).toEqual([0, 17, 4, 4, 4, 3, 2, 2]);
  });

  test("利き: 飛び駒は間に駒があると止まる。桂は跳び越える", () => {
    const { board } = parseSfen("8k/9/9/9/8R/9/9/9/9 -");
    expect(isInCheck(board, -1)).toBe(true);
    const blocked = parseSfen("8k/9/8p/9/8R/9/9/9/9 -").board;
    expect(isInCheck(blocked, -1)).toBe(false);
    // 2 三の桂は 1 一と 3 一に利く
    const knight = parseSfen("8k/9/7N1/9/9/9/9/9/9 -").board;
    expect(isAttacked(knight, 8, 1)).toBe(true);
    expect(isAttacked(knight, 6, 1)).toBe(true);
    expect(isAttacked(knight, 7, 1)).toBe(false);
  });

  test("王手だけの手: 頭金は王手、離れた金打ちは王手にならない", () => {
    const p = pos("8k/9/8P/9/9/9/9/9/9 G");
    const checks = usi(p, checkingMoves);
    expect(checks).toContain("G*1b");
    expect(checks).toContain("G*2b");
    expect(checks).not.toContain("G*3c");
    // 1 三の歩を突く 1b は歩が金に守られていないので王手だが、玉で取れる
    expect(checks).toContain("1c1b");
  });

  test("王手された玉方は、逃げる・取る・合駒しか指せない", () => {
    // 1 九の飛車で 1 一の玉に王手。合駒は間（1 二〜1 八）に打てる
    const p = applyMove(pos("8k/9/9/9/9/9/9/9/7R1 -"), parseUsiMove("2i1i")!);
    expect(p.turn).toBe(-1);
    const replies = legalMoves(p).map(formatUsiMove);
    expect(replies).toContain("1a2a");
    expect(replies).toContain("1a2b");
    expect(replies).toContain("G*1b");
    expect(replies).toContain("P*1h");
    // 間でないところには打てない
    expect(replies).not.toContain("G*2c");
  });

  test("打ち歩詰めは指せない（突き歩詰めはよい）", () => {
    // 1 一の玉。3 二の金が 2 一・2 二を押さえ、1 三の金が 1 二を守る。1 二に歩を打つと詰みなので打てない
    const drop = pos("8k/6G2/8G/9/9/9/9/9/9 P");
    expect(usi(drop, checkingMoves)).not.toContain("P*1b");
    expect(usi(drop, legalMoves)).not.toContain("P*1b");
    // 盤上の歩を突いて詰ませるのはよい（1 五の香が 1 二を守る）
    const push = pos("8k/6G2/8P/9/8L/9/9/9/9 -");
    expect(usi(push, checkingMoves)).toContain("1c1b");
  });

  test("二歩と行き所のない駒は打てない", () => {
    const p = pos("8k/9/9/9/9/9/9/9/7P1 PN");
    const drops = usi(p, legalMoves).filter((m) => m.includes("*"));
    expect(drops.some((m) => m.startsWith("P*2"))).toBe(false); // 2 筋に歩がある
    expect(drops).not.toContain("P*3a"); // 一段目の歩
    expect(drops).not.toContain("N*3b"); // 二段目の桂
    expect(drops).toContain("N*3c");
  });

  test("取った駒は成りを戻して持ち駒になる", () => {
    const p = pos("8k/9/9/9/9/9/9/9/9 -");
    p.board[4 * 9 + 4] = 9 * -1; // 5 五に玉方のと
    p.board[5 * 9 + 4] = KI; // 5 六に攻め方の金
    const next = applyMove(p, parseUsiMove("5f5e")!);
    expect(next.hands[1][FU]).toBe(1);
    expect(next.board.includes(OU * -1)).toBe(true);
  });
});
