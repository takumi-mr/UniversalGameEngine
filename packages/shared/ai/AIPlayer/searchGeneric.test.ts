// 探索系 AI（MCTS / Minimax）が、特定のゲームを前提にせず動くことの確認:
// 乱数を使うルール、message に勝者 ID を書かないルール、3 人以上・同時手番、思考時間の上限
import { describe, expect, it } from "bun:test";
import { requireRng, type BaseGameAction, type BaseGameState, type GameRuleset } from "@engine/sdk";
import { MCTSPlayer } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import { MinimaxPlayer } from "@engine/shared/ai/AIPlayer/MinimaxPlayer";
import { chooseActor, outcomeFor } from "@engine/shared/ai/searchUtils";
import {
  TicTacToeRuleset,
  type TicTacToeState,
} from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { ChessRuleset } from "@engine/ext-chess/rules/ChessRuleset";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

/**
 * N 人の石取り: 手番の人が 1〜2 個取り、最後の石を取った人の勝ち。
 * dice: true なら取るたびに乱数で石が 0〜1 個増える（reduce が rng を必須にする）。
 * message には勝者 ID を書かない
 */
interface PileState extends BaseGameState {
  stones: number;
  order: string[];
  turn: number;
  lastTaker?: string;
}
type PileAction = BaseGameAction & { type: "TAKE"; count: number };
const pileRuleset = (dice: boolean): GameRuleset<PileState, PileAction> => ({
  getInitialState: () => ({ status: "PLAYING", stones: 0, order: [], turn: 0 }),
  isValidAction: (s, a) => a.playerId === s.order[s.turn] && a.count >= 1 && a.count <= s.stones,
  reduce: (s, a, rng) => {
    const growth = dice ? requireRng(rng, "pile").nextInt(0, 1) : 0;
    const stones = s.stones - a.count;
    const turn = (s.turn + 1) % s.order.length;
    return {
      ...s,
      stones: stones === 0 ? 0 : stones + growth,
      lastTaker: a.playerId,
      turn,
      activePlayers: stones === 0 ? [] : [s.order[turn]],
    };
  },
  checkWinCondition: (s) =>
    s.stones === 0 && s.lastTaker
      ? { isFinished: true, winnerIds: [s.lastTaker], message: "Game over" }
      : { isFinished: false },
  getLegalActions: (s, id) =>
    s.status === "PLAYING" && id === s.order[s.turn]
      ? [1, 2]
          .filter((n) => n <= s.stones)
          .map((count) => ({ type: "TAKE" as const, count, playerId: id }))
      : [],
});
const pile = (stones: number, order: string[]): PileState => ({
  status: "PLAYING",
  stones,
  order,
  turn: 0,
  activePlayers: [order[0]],
});

describe("searchUtils", () => {
  it("勝敗は winnerIds で判定する（引き分け・同時勝利も扱う）", () => {
    expect(outcomeFor({ isFinished: true, winnerIds: ["a"], message: "O Wins" }, "a")).toBe(1);
    expect(outcomeFor({ isFinished: true, winnerIds: ["b"] }, "a")).toBe(0);
    expect(outcomeFor({ isFinished: true, winnerIds: [] }, "a")).toBe(0.5);
    expect(outcomeFor({ isFinished: true, winnerIds: ["a", "b"] }, "b")).toBe(1);
  });

  it("手番のうち合法手を持つプレイヤーを選ぶ（prefer を優先）", () => {
    const s = { ...pile(3, ["a", "b"]), activePlayers: ["b", "a"] };
    // b は手番表（order）では指せないので飛ばされる
    expect(chooseActor(pileRuleset(false), s)?.actor).toBe("a");
    expect(chooseActor(pileRuleset(false), { ...s, activePlayers: [] })).toBeNull();
  });
});

describe.each([
  [
    "MCTS",
    (id: string, r: GameRuleset<PileState, PileAction>) =>
      new MCTSPlayer(id, r, { iterations: 400, seed: 1 }),
  ],
  [
    "Minimax",
    (id: string, r: GameRuleset<PileState, PileAction>) =>
      new MinimaxPlayer(id, r, { maxDepth: 4, seed: 1 }),
  ],
] as const)("%s", (_name, create) => {
  it("message に勝者 ID が無くても、1 手で勝てる手を選ぶ", async () => {
    const r = pileRuleset(false);
    const s = pile(2, ["p1", "p2"]);
    const move = await create("p1", r).computeNextMove(s, r.getLegalActions(s, "p1"));
    expect(move).toMatchObject({ count: 2, playerId: "p1" });
  });

  it("乱数を使うルールでも探索できる（探索用の乱数を渡す）", async () => {
    const r = pileRuleset(true);
    const s = pile(5, ["p1", "p2"]);
    const move = await create("p1", r).computeNextMove(s, r.getLegalActions(s, "p1"));
    expect(move?.type).toBe("TAKE");
  });

  it("3 人のゲームでも 1 手で勝てる手を選び、最後まで指せる", async () => {
    const r = pileRuleset(false);
    expect(
      await create("p2", r).computeNextMove(
        { ...pile(2, ["p2", "p3", "p1"]) },
        r.getLegalActions(pile(2, ["p2", "p3", "p1"]), "p2"),
      ),
    ).toMatchObject({ count: 2 });

    const engine = new UniversalEngine(r, {});
    engine.loadState(pile(7, ["p1", "p2", "p3"]));
    const ais = new Map(["p1", "p2", "p3"].map((id) => [id, create(id, r)]));
    for (let i = 0; i < 20 && !r.checkWinCondition(engine.getState()).isFinished; i++) {
      const actor = engine.getState().activePlayers![0];
      const move = await ais
        .get(actor)!
        .computeNextMove(engine.getState(), engine.getLegalActions(actor));
      expect(engine.dispatch(move!, { builtin: false })).toBe(true);
    }
    expect(r.checkWinCondition(engine.getState()).isFinished).toBe(true);
  });
});

describe("三目並べ（プレイヤー ID が message に出ないゲーム）", () => {
  const state: TicTacToeState = {
    status: "PLAYING",
    board: [1, 1, 0, -1, -1, 0, 0, 0, 0],
    turn: 1,
    players: { "1": "p1", "-1": "p2" },
    activePlayers: ["p1"],
  };
  it("Minimax / MCTS とも勝ち手（index 2）を選ぶ", async () => {
    const legal = TicTacToeRuleset.getLegalActions(state, "p1");
    expect(
      (
        await new MinimaxPlayer("p1", TicTacToeRuleset, { maxDepth: 3 }).computeNextMove(
          state,
          legal,
        )
      )?.index,
    ).toBe(2);
    expect(
      (
        await new MCTSPlayer("p1", TicTacToeRuleset, { iterations: 800, seed: 3 }).computeNextMove(
          state,
          legal,
        )
      )?.index,
    ).toBe(2);
  });
});

describe("思考時間の上限", () => {
  it("重いゲーム（チェス）でも timeLimitMs 付近で手を返す", async () => {
    const engine = new UniversalEngine(ChessRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "w" });
    engine.dispatch({ type: "JOIN", playerId: "b" });
    engine.dispatch({ type: "START", playerId: "w" });
    const state = engine.getState();
    const actor = state.activePlayers![0];
    const legal = engine.getLegalActions(actor);

    for (const ai of [
      new MCTSPlayer(actor, ChessRuleset, { iterations: 1_000_000, timeLimitMs: 300 }),
      new MinimaxPlayer(actor, ChessRuleset, { maxDepth: 10, timeLimitMs: 300 }),
    ]) {
      const start = Date.now();
      const move = await ai.computeNextMove(state, legal);
      expect(Date.now() - start).toBeLessThan(1500);
      expect(
        legal.some((a) => JSON.stringify({ ...a, playerId: actor }) === JSON.stringify(move)),
      ).toBe(true);
    }
  });
});
