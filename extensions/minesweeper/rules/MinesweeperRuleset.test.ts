import { expect, test, describe } from "bun:test";
import { MinesweeperRuleset as RealMinesweeperRuleset } from "@engine/ext-minesweeper/rules/MinesweeperRuleset";
import type {
  MinesweeperState,
  MinesweeperAction,
} from "@engine/ext-minesweeper/rules/MinesweeperRuleset";
import { withTestRng } from "@engine/shared/testing/withTestRng";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

// ルールセットを直接呼ぶテストなので、固定シードの RNG を補う
const MinesweeperRuleset = withTestRng(RealMinesweeperRuleset);

describe("MinesweeperRuleset", () => {
  test("getInitialState should return correct initial state", () => {
    const state = MinesweeperRuleset.getInitialState({
      rows: 5,
      cols: 5,
      mineCount: 3,
    });
    expect(state.status).toBe("WAITING");
    expect(state.board.length).toBe(5);
    expect(state.board[0].length).toBe(5);
    expect(state.mineCount).toBe(3);
    expect(state.isInitialized).toBe(false);
    // All cells should be hidden
    expect(state.board[0][0].secret.visibleTo).toEqual([]);
  });

  test("First REVEAL should initialize mines correctly", () => {
    const state = MinesweeperRuleset.getInitialState({
      rows: 3,
      cols: 3,
      mineCount: 1,
    });
    state.status = "PLAYING";

    // Reveal (1, 1)
    const nextState = MinesweeperRuleset.reduce(state, {
      type: "REVEAL",
      row: 1,
      col: 1,
      playerId: "p1",
    });

    expect(nextState.isInitialized).toBe(true);
    expect(nextState.board[1][1].isRevealed).toBe(true);
    expect(nextState.board[1][1].secret.visibleTo).toEqual(["*"]);
    expect(nextState.board[1][1].secret.value.isMine).toBe(false); // First move safety

    // Check if exactly one mine is placed elsewhere
    let mineCount = 0;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        if (nextState.board[r][c].secret.value.isMine) mineCount++;
      }
    }
    expect(mineCount).toBe(1);
  });

  test("Recursive reveal should work for 0 neighbor mines", () => {
    const state = MinesweeperRuleset.getInitialState({
      rows: 3,
      cols: 3,
      mineCount: 0,
    });
    state.status = "PLAYING";

    // Reveal (1, 1). Since there are no mines, it should reveal everything.
    const nextState = MinesweeperRuleset.reduce(state, {
      type: "REVEAL",
      row: 1,
      col: 1,
      playerId: "p1",
    });

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        expect(nextState.board[r][c].isRevealed).toBe(true);
        expect(nextState.board[r][c].secret.visibleTo).toEqual(["*"]);
      }
    }
  });

  test("FLAG should toggle isFlagged", () => {
    const state = MinesweeperRuleset.getInitialState({
      rows: 3,
      cols: 3,
      mineCount: 1,
    });
    state.status = "PLAYING";

    let nextState = MinesweeperRuleset.reduce(state, {
      type: "FLAG",
      row: 0,
      col: 0,
      playerId: "p1",
    });
    expect(nextState.board[0][0].isFlagged).toBe(true);

    nextState = MinesweeperRuleset.reduce(nextState, {
      type: "FLAG",
      row: 0,
      col: 0,
      playerId: "p1",
    });
    expect(nextState.board[0][0].isFlagged).toBe(false);
  });

  test("Hit a mine should result in loss", () => {
    const state = MinesweeperRuleset.getInitialState({
      rows: 3,
      cols: 3,
      mineCount: 7,
    }); // 7 mines in 3x3
    state.status = "PLAYING";

    // First move at (0, 0)
    const nextState = MinesweeperRuleset.reduce(state, {
      type: "REVEAL",
      row: 0,
      col: 0,
      playerId: "p1",
    });

    // Since there are 8 mines and only 9 cells, and (0, 0) is safe, every other cell MUST be a mine.
    const result = MinesweeperRuleset.checkWinCondition(nextState);
    expect(result.isFinished).toBe(false);

    // Find a mine cell
    let mineRow = -1,
      mineCol = -1;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        if (nextState.board[r][c].secret.value.isMine) {
          mineRow = r;
          mineCol = c;
          break;
        }
      }
    }

    // Reveal a mine
    const lostState = MinesweeperRuleset.reduce(nextState, {
      type: "REVEAL",
      row: mineRow,
      col: mineCol,
      playerId: "p1",
    });
    const finalResult = MinesweeperRuleset.checkWinCondition(lostState);
    expect(finalResult.isFinished).toBe(true);
    expect(finalResult.winnerIds).toEqual([]);
    expect(finalResult.message).toBe("Game Over! You hit a mine.");

    // Apply result should reveal all mines
    const finishedState = MinesweeperRuleset.applyWinResult!(lostState, finalResult);
    expect(finishedState.status).toBe("FINISHED");
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        if (finishedState.board[r][c].secret.value.isMine) {
          expect(finishedState.board[r][c].isRevealed).toBe(true);
          expect(finishedState.board[r][c].secret.visibleTo).toEqual(["*"]);
        }
      }
    }
  });

  test("未公開セルをマスクしてもクライアントは secret.isMine/neighborMines を安全に読める（'?' に潰れない）", () => {
    // UniversalEngine.getMaskedState() を通した「クライアントが実際に受け取る形」を検証する。
    // autoMask() は Secret<T> を見つけると中身(T)そのものかマスク値に「置き換える」ため、
    // マスク後の secret は `.value` を持たない（Masked<T> 型を参照）。
    // createSecret に maskedValue を渡し忘れると、未公開セルの secret は文字列 "?" になり、
    // フロント側の `cell.secret.isMine` アクセスが undefined 経由で不正な表示になる
    // （初期盤面は全マス未公開なので即座に影響する）。
    const engine = new UniversalEngine<MinesweeperState, MinesweeperAction>(
      withTestRng(RealMinesweeperRuleset),
      { playerIds: ["p1"] },
    );
    const masked = engine.getMaskedState("p1") as unknown as {
      board: { isRevealed: boolean; secret: { isMine: boolean; neighborMines: number } }[][];
    };

    for (const row of masked.board) {
      for (const cell of row) {
        expect(cell.isRevealed).toBe(false);
        expect(typeof cell.secret).toBe("object");
        expect(cell.secret.isMine).toBe(false);
        expect(cell.secret.neighborMines).toBe(0);
      }
    }
  });

  test("Clear all mines should result in win", () => {
    const state = MinesweeperRuleset.getInitialState({
      rows: 3,
      cols: 3,
      mineCount: 8,
    });
    state.status = "PLAYING";
    state.players = { 1: "p1" };

    // First move at (0, 0) reveals the only non-mine cell
    const nextState = MinesweeperRuleset.reduce(state, {
      type: "REVEAL",
      row: 0,
      col: 0,
      playerId: "p1",
    });

    const result = MinesweeperRuleset.checkWinCondition(nextState);
    expect(result.isFinished).toBe(true);
    expect(result.winnerIds).toEqual(["p1"]);
  });
});

describe("MinesweeperRuleset: 拒否の理由（explainInvalidAction）", () => {
  test("開いたマス・旗のあるマス", () => {
    const state = MinesweeperRuleset.getInitialState({ rows: 2, cols: 2, mineCount: 1 });
    state.status = "PLAYING";
    state.board[0][0].isRevealed = true;
    state.board[0][1].isFlagged = true;
    const explain = RealMinesweeperRuleset.explainInvalidAction!;
    expect(explain(state, { type: "REVEAL", row: 0, col: 0 })).toEqual({ code: "ALREADY_OPEN" });
    expect(explain(state, { type: "FLAG", row: 0, col: 0 })).toEqual({ code: "ALREADY_OPEN" });
    expect(explain(state, { type: "REVEAL", row: 0, col: 1 })).toEqual({ code: "FLAGGED" });
    expect(explain(state, { type: "FLAG", row: 0, col: 1 })).toBeUndefined();
  });
});
