// ルールの単体テスト（vitest）。ルールセットは純粋関数なので、エンジンなしで直接呼んで確かめられる。
// エンジン込みの確認（決定論・スキーマ・マスクなど）は `npm run check`（uge-ext check）が行う。
import { describe, expect, it } from "vitest";
import { resolveActionSchema } from "@takumi-mr/uge-sdk";
import {
  COLUMNS,
  ConnectFourRuleset as R,
  findLine,
  landingRow,
  ROWS,
  type ConnectFourAction,
  type ConnectFourState,
} from "./rules";

const A = "alice"; // 席 1（先手）
const B = "bob"; // 席 2

/** 対局中の初期状態 */
function start(options?: { connect?: number }): ConnectFourState {
  return {
    ...R.getInitialState(options),
    status: "PLAYING",
    players: { "1": A, "2": B },
    activePlayers: [A],
  };
}

/** 交互に cols の列へ落とす（先手から） */
function play(cols: number[], state = start()): ConnectFourState {
  return cols.reduce((s, col) => {
    const playerId = s.turn === "1" ? A : B;
    const action: ConnectFourAction = { type: "DROP", col, playerId };
    expect(R.isValidAction(s, action)).toBe(true);
    return R.reduce(s, action);
  }, state);
}

describe("ConnectFourRuleset", () => {
  it("石はその列のいちばん下の空きに入り、手番が交代する", () => {
    const s = play([3, 3]);
    expect(s.board[ROWS - 1]![3]).toBe("1");
    expect(s.board[ROWS - 2]![3]).toBe("2");
    expect(s.turn).toBe("1");
    expect(s.activePlayers).toEqual([A]);
    expect(s.lastMove).toEqual({ row: ROWS - 2, col: 3 });
  });

  it("手番でない人・満杯の列・範囲外の列には置けない", () => {
    const s = start();
    expect(R.isValidAction(s, { type: "DROP", col: 0, playerId: B })).toBe(false);
    const full = play([0, 0, 0, 0, 0, 0]);
    expect(landingRow(full.board, 0)).toBe(-1);
    expect(R.isValidAction(full, { type: "DROP", col: 0, playerId: A })).toBe(false);
    expect(R.getLegalActions(full, A).map((a) => (a.type === "DROP" ? a.col : -1))).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    const schema = resolveActionSchema(R, s)!;
    expect(schema.safeParse({ type: "DROP", col: COLUMNS }).success).toBe(false);
    expect(schema.safeParse({ type: "DROP", col: 6 }).success).toBe(true);
  });

  it.each([
    ["横", [0, 0, 1, 1, 2, 2, 3]],
    ["縦", [0, 1, 0, 1, 0, 1, 0]],
    ["右上がり", [0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]],
    ["左上がり", [6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3]],
  ])("%s に 4 つ並べたら勝ち", (_name, cols) => {
    const s = play(cols as number[]);
    expect(s.winner?.seat).toBe("1");
    expect(s.winner?.cells).toHaveLength(4);
    expect(s.activePlayers).toEqual([]);
    expect(R.checkWinCondition(s)).toMatchObject({ isFinished: true, winnerIds: [A] });
    expect(R.getLegalActions(s, B)).toEqual([]);
  });

  it("5 つ以上並んでも 1 本として見つかる", () => {
    const s = play([0, 0, 1, 1, 3, 3, 4, 4]);
    // 2 列目を埋めると 0,1,2,3,4 の 5 つが並ぶ
    const done = play([2], s);
    expect(findLine(done.board, ROWS - 1, 2)).toHaveLength(5);
  });

  it("盤が埋まって誰も並べなければ引き分け", () => {
    // 列ごとの落とす順を工夫して 4 つ並びを作らずに埋める
    const order = [0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 2, 3, 2, 3, 2, 3, 3, 2, 3, 2, 3, 2];
    const rest = [4, 5, 4, 5, 4, 5, 5, 4, 5, 4, 5, 4, 6, 6, 6, 6, 6, 6];
    const s = play([...order, ...rest]);
    expect(s.winner).toBeUndefined();
    expect(R.checkWinCondition(s)).toEqual({ isFinished: true, winnerIds: [], message: "Draw" });
  });

  it("投了した人の負け", () => {
    const s = R.reduce(play([3]), { type: "RESIGN", playerId: A });
    expect(R.checkWinCondition(s)).toMatchObject({ isFinished: true, winnerIds: [B] });
  });

  it("reduce は受け取った状態を書き換えない", () => {
    const before = play([3, 4]);
    const snapshot = JSON.stringify(before);
    play([2], before);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  describe("並べる数（作成時オプション connect）", () => {
    it("3 にすると 3 つ並べた時点で勝ち", () => {
      const s = play([0, 0, 1, 1, 2], start({ connect: 3 }));
      expect(s.winner?.seat).toBe("1");
      expect(s.winner?.cells).toHaveLength(3);
    });

    it("5 にすると 4 つ並べてもまだ続き、5 つで勝ち", () => {
      const four = play([0, 0, 1, 1, 2, 2, 3], start({ connect: 5 }));
      expect(four.winner).toBeUndefined();
      expect(four.activePlayers).toEqual([B]);
      expect(play([3, 4], four).winner?.cells).toHaveLength(5);
    });

    it("connect の無い 1.0.0 の状態は 4 として動く", () => {
      const { connect: _connect, ...legacy } = start();
      expect(play([0, 0, 1, 1, 2, 2, 3], legacy).winner?.seat).toBe("1");
    });
  });
});
