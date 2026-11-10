// uge-ext tournament の、AI の書き方・読み込んだゲームでの実行・人が読む形。
import { describe, expect, it } from "bun:test";
import tictactoe from "@engine/ext-tictactoe";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { variableSeatsGame } from "@engine/shared/testing/variableSeatsGame";
import {
  DEFAULT_AGENT_SPECS,
  formatTournament,
  parseAgentSpec,
  runTournamentRequest,
} from "@engine/extension-builder/tournament";

const variableSeatsExtension = variableSeatsGame as unknown as AnyGameExtension;

describe("parseAgentSpec", () => {
  it("random / mcts / minimax と、反復回数・深さの指定を読む", () => {
    expect(parseAgentSpec("random")).toEqual({ id: "random", agent: "random" });
    expect(parseAgentSpec("mcts")).toEqual({
      id: "mcts",
      agent: { kind: "mcts", iterations: undefined },
    });
    expect(parseAgentSpec("mcts:300")).toEqual({
      id: "mcts:300",
      agent: { kind: "mcts", iterations: 300 },
    });
    expect(parseAgentSpec("minimax:5")).toEqual({
      id: "minimax:5",
      agent: { kind: "minimax", depth: 5 },
    });
  });

  it("知らない種類・正でない数・ランダムへの引数は理由つきで拒否する", () => {
    expect(() => parseAgentSpec("alphazero")).toThrow(/Unknown agent "alphazero"/);
    expect(() => parseAgentSpec("mcts:0")).toThrow(/iteration count must be a positive integer/);
    expect(() => parseAgentSpec("minimax:x")).toThrow(/depth must be a positive integer/);
    expect(() => parseAgentSpec("random:3")).toThrow(/takes no argument/);
  });
});

describe("runTournamentRequest / formatTournament", () => {
  it("AI を指定しなければ既定の 3 つで総当たりし、表・Elo・均衡を人が読む形にする", async () => {
    const report = await runTournamentRequest(tictactoe, {
      config: { gamesPerPairing: 6, seed: "cli" },
    });
    expect(report.config.agents).toEqual([...DEFAULT_AGENT_SPECS]);
    const text = formatTournament(report);
    expect(text).toContain("tictactoe@");
    expect(text).toContain("Standings (by Bradley–Terry Elo)");
    expect(text).toContain("Score matrix");
    expect(text).toContain("Pairings (6 games each, seats swapped)");
    expect(text).toContain("First seat");
    for (const spec of DEFAULT_AGENT_SPECS) expect(text).toContain(spec);
  }, 30_000);

  it("先手の基準は人数で割った値（2 人は 0.500、3 人は 0.333）", async () => {
    const two = await runTournamentRequest(tictactoe, { config: { gamesPerPairing: 2 } });
    expect(formatTournament(two)).toContain("(0.500 = no first-seat advantage)");
    const three = await runTournamentRequest([variableSeatsExtension], {
      config: { players: 3, gamesPerPairing: 3 },
    });
    expect(formatTournament(three)).toContain("(0.333 = no first-seat advantage)");
  }, 30_000);

  it("知らないゲームは、選べるゲームを添えて拒否する", async () => {
    await expect(
      runTournamentRequest(tictactoe, { type: "nope", config: { gamesPerPairing: 2 } }),
    ).rejects.toThrow(/Unknown game "nope" \(games: tictactoe\)/);
  });
});
