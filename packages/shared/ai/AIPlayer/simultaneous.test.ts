// 探索 AI の読み方の回帰テスト（searchTree.ts）:
// 1. 同時手番では、まだ出していない人は他の人の手を見ずに選ぶものとして読む（decoupled UCT）
// 2. ルールの中の乱数は反復ごとに引き直す（偶然の結果を 1 回分に固定して読まない）
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  requireRng,
  type BaseGameAction,
  type FlowState,
  type IAIStateDeterminizer,
  type Secret,
} from "@engine/sdk";
import { MCTSPlayer } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import { InformationSetMCTSPlayer } from "@engine/shared/ai/AIPlayer/ISMCTSPlayer";
import { createTestMatch } from "@engine/extension-builder/testing";

// --- 1. 同時手番 ---
// a: HEADS / TAILS / PASS、b: HEADS / TAILS を同時に伏せて出す。同じ面なら a の勝ち、違えば b の勝ち。
// PASS は 40% で a の勝ち。同時に出すなら a は HEADS / TAILS を半々で出すのが最善（勝率 50%）で、PASS は損。
// 木の中で b が a の手を見て選ぶと、HEADS / TAILS は必ず負けに見え、a は損な PASS を選んでしまう
type Choice = "HEADS" | "TAILS" | "PASS";
interface PenniesState extends FlowState {
  picks: Record<string, Secret<Choice>>;
  winner?: string;
}
type PenniesAction = BaseGameAction & { type: "PICK"; choice: Choice };

const pennies = defineFlowRuleset<PenniesState, PenniesAction>({
  setup: () => ({ status: "WAITING", players: { "1": null, "2": null }, picks: {} }),
  actionSchema: z.object({ type: z.literal("PICK"), choice: z.enum(["HEADS", "TAILS", "PASS"]) }),
  phases: {
    pick: {
      turn: { active: "all" },
      moves: {
        PICK: {
          isValid: (s, a, ctx) => a.choice !== "PASS" || ctx.playerId === s.flow.playOrder[0],
          enumerate: (s, id) =>
            (id === s.flow.playOrder[0] ? ["HEADS", "TAILS", "PASS"] : ["HEADS", "TAILS"]).map(
              (choice) => ({ type: "PICK" as const, choice: choice as Choice }),
            ),
          apply: (s, a, ctx) => ({
            ...s,
            picks: { ...s.picks, [ctx.playerId]: createSecret(a.choice, [ctx.playerId]) },
          }),
        },
      },
      endIf: (s) => Object.keys(s.picks).length === 2,
      onEnd: (s, ctx) => {
        const [a, b] = s.flow.playOrder as [string, string];
        const ca = s.picks[a]!.value;
        if (ca === "PASS") return { ...s, winner: requireRng(ctx.rng).nextFloat() < 0.4 ? a : b };
        return { ...s, winner: ca === s.picks[b]!.value ? a : b };
      },
    },
  },
  maskAction: () => null,
  checkWinCondition: (s) =>
    s.winner ? { isFinished: true, winnerIds: [s.winner] } : { isFinished: false },
});

const penniesDeterminizer: IAIStateDeterminizer<PenniesState> = {
  determinize(masked, _viewer, rng) {
    const picks = Object.fromEntries(
      Object.entries(masked.picks).map(([id, pick]) => {
        const seen: unknown = pick;
        const choice: Choice =
          seen === "HEADS" || seen === "TAILS" || seen === "PASS"
            ? seen
            : (rng?.nextFloat() ?? 0) < 0.5
              ? "HEADS"
              : "TAILS";
        return [id, createSecret(choice, [id])];
      }),
    );
    return { ...masked, picks };
  },
};

const TRIALS = 40;

async function penniesChoices(opponentFirst: boolean): Promise<Record<Choice, number>> {
  const counts: Record<Choice, number> = { HEADS: 0, TAILS: 0, PASS: 0 };
  for (let seed = 1; seed <= TRIALS; seed++) {
    const match = createTestMatch(pennies, { players: ["a", "b"], seed: `s${seed}` });
    if (opponentFirst) match.act("b", { type: "PICK", choice: seed % 2 ? "HEADS" : "TAILS" });
    const { view, hiddenInformation } = match.aiView("a");
    // ホストと同じく、見えない情報があれば ISMCTS、無ければ MCTS
    const ai = hiddenInformation
      ? new InformationSetMCTSPlayer("a", pennies, penniesDeterminizer, { iterations: 800, seed })
      : new MCTSPlayer("a", pennies, { iterations: 800, seed });
    const action = await ai.computeNextMove(view, match.legalActions("a"), { hiddenInformation });
    counts[action!.choice]++;
  }
  return counts;
}

describe("同時手番", () => {
  it("AI が先に出す（相手がまだ出していない）ときも、相手は AI の手を見ずに選ぶものとして読む", async () => {
    const counts = await penniesChoices(false);
    // 損な PASS はほとんど選ばず、HEADS / TAILS の両方を出す
    expect(counts.PASS).toBeLessThanOrEqual(TRIALS * 0.15);
    expect(counts.HEADS).toBeGreaterThan(0);
    expect(counts.TAILS).toBeGreaterThan(0);
  });

  it("AI が後に出す（相手は伏せて出し済み）ときは、相手の手を決定化で埋めて読む", async () => {
    const counts = await penniesChoices(true);
    expect(counts.PASS).toBeLessThanOrEqual(TRIALS * 0.15);
    expect(counts.HEADS).toBeGreaterThan(0);
    expect(counts.TAILS).toBeGreaterThan(0);
  });
});

// --- 2. ルールの中の乱数 ---
// SAFE は 60% で勝ち、RISKY は 50% で勝つ（どちらもルールの乱数で決まる）。正しく平均すれば SAFE を選ぶ。
// 偶然の結果を最初の 1 回分に固定して読むと、引いた結果しだいで RISKY を選んでしまう
interface DiceState extends FlowState {
  winner?: string;
}
type DiceAction = (BaseGameAction & { type: "SAFE" }) | (BaseGameAction & { type: "RISKY" });
const dice = defineFlowRuleset<DiceState, DiceAction>({
  setup: () => ({ status: "WAITING", players: { "1": null, "2": null } }),
  actionSchema: z.object({ type: z.enum(["SAFE", "RISKY"]) }),
  turn: { maxMoves: 1 },
  moves: {
    SAFE: {
      enumerate: () => [{ type: "SAFE" as const }],
      apply: (s, _a, ctx) => ({
        ...s,
        winner: requireRng(ctx.rng).nextFloat() < 0.6 ? ctx.playerId : "house",
      }),
    },
    RISKY: {
      enumerate: () => [{ type: "RISKY" as const }],
      apply: (s, _a, ctx) => ({
        ...s,
        winner: requireRng(ctx.rng).nextFloat() < 0.5 ? ctx.playerId : "house",
      }),
    },
  },
  checkWinCondition: (s) =>
    s.winner ? { isFinished: true, winnerIds: [s.winner] } : { isFinished: false },
});

describe("ルールの中の乱数", () => {
  it("偶然の結果を反復ごとに引き直し、期待値の高い手を選ぶ", async () => {
    let safe = 0;
    for (let seed = 1; seed <= TRIALS; seed++) {
      const match = createTestMatch(dice, { players: ["a", "b"], seed: `d${seed}` });
      const mover = match.activePlayers[0]!;
      const ai = new MCTSPlayer(mover, dice, { iterations: 2000, seed });
      const action = await ai.computeNextMove(match.state, match.legalActions(mover));
      if (action!.type === "SAFE") safe++;
    }
    expect(safe).toBeGreaterThanOrEqual(TRIALS * 0.8);
  });
});
