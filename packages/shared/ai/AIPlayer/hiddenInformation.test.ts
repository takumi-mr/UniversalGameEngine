// 見えない情報があるゲームで、探索系 AI が相手の手札などを覗かずに指すこと
import { describe, expect, it } from "bun:test";
import {
  createSecret,
  type BaseGameAction,
  type BaseGameState,
  type GameRuleset,
} from "@engine/sdk";
import { gameRegistry } from "@engine/extension-host";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { createSearchPlayer } from "@engine/shared/ai/createSearchPlayer";
import { InformationSetMCTSPlayer } from "@engine/shared/ai/AIPlayer/ISMCTSPlayer";
import { DeterminizedPlayer } from "@engine/shared/ai/AIPlayer/DeterminizedPlayer";
import { MinimaxPlayer } from "@engine/shared/ai/AIPlayer/MinimaxPlayer";
import { DaifugoDeterminizer } from "@engine/ext-daifugo/ai/DaifugoDeterminizer";
import type { DaifugoState } from "@engine/ext-daifugo/rules/DaifugoRuleset";

/** 3 人の大富豪を開始した局面 */
function daifugo() {
  const def = gameRegistry.getDefinition("daifugo")!;
  const engine = new UniversalEngine(def.ruleset, { serverSeed: "s", clientSeed: "c" });
  for (const id of ["p1", "p2", "p3"]) engine.dispatch({ type: "JOIN", playerId: id });
  engine.dispatch({ type: "START", playerId: "p1" });
  return { def, engine };
}

describe("UniversalEngine.hasHiddenInformationFor", () => {
  it("閲覧権限の無い Secret があるときだけ true", () => {
    const { engine } = daifugo();
    expect(engine.hasHiddenInformationFor("p1")).toBe(true);
    expect(engine.hasHiddenInformationFor("SPECTATOR")).toBe(true);
    const ttt = new UniversalEngine(gameRegistry.getDefinition("tictactoe")!.ruleset, {});
    expect(ttt.hasHiddenInformationFor("p1")).toBe(false);
  });

  it("全員に見える Secret（'*'）は隠れた情報に数えない", () => {
    const rules: GameRuleset<BaseGameState & { open: unknown }, BaseGameAction> = {
      getInitialState: () => ({ status: "PLAYING", open: createSecret(1, ["*"]) }),
      isValidAction: () => true,
      reduce: (s) => s,
      checkWinCondition: () => ({ isFinished: false }),
      getLegalActions: () => [],
    };
    expect(new UniversalEngine(rules, {}).hasHiddenInformationFor("p1")).toBe(false);
  });
});

describe("createSearchPlayer", () => {
  const def = (type: string) => gameRegistry.getDefinition(type)!;
  it("見えない情報が無ければ MCTS / Minimax", () => {
    expect(createSearchPlayer(def("tictactoe"), "mcts", "p1", false).kind).toBe("mcts");
    expect(createSearchPlayer(def("tictactoe"), "minimax", "p1", false).kind).toBe("minimax");
  });
  it("見えない情報があり決定化があれば ISMCTS / PIMC", () => {
    expect(createSearchPlayer(def("daifugo"), "mcts", "p1", true).kind).toBe("ismcts");
    expect(createSearchPlayer(def("daifugo"), "minimax", "p1", true).kind).toBe("pimc-minimax");
  });
  it("決定化が無ければ覗かずにランダムに指す", () => {
    expect(createSearchPlayer(def("texas_holdem"), "mcts", "p1", true).kind).toBe(
      "random-no-determinizer",
    );
  });
});

describe("マスク済みの状態からの探索", () => {
  it("ISMCTS / PIMC は AI 視点でマスクした状態から合法手を返す", async () => {
    const { engine } = daifugo();
    const actor = engine.getState().activePlayers![0];
    const masked = engine.getMaskedState(actor) as DaifugoState;
    const legal = engine.getLegalActions(actor);
    const determinizer = new DaifugoDeterminizer();

    for (const ai of [
      new InformationSetMCTSPlayer(
        actor,
        gameRegistry.getDefinition("daifugo")!.ruleset,
        determinizer,
        {
          iterations: 200,
          timeLimitMs: 300,
          seed: 1,
        },
      ),
      new DeterminizedPlayer(
        new MinimaxPlayer(actor, gameRegistry.getDefinition("daifugo")!.ruleset, { maxDepth: 2 }),
        determinizer,
        { samples: 4, timeLimitMs: 300, seed: 1 },
      ),
    ]) {
      const move = await ai.computeNextMove(masked, legal, { hiddenInformation: true });
      const key = (a: BaseGameAction) => JSON.stringify({ ...a, playerId: actor });
      expect(legal.map(key)).toContain(key(move!));
    }
  });

  it("ISMCTS は乱数を使うルール・思考時間の上限でも手を返す", async () => {
    // 山札が Secret の HighLow（乱数を使う）
    const def = gameRegistry.getDefinition("high_low")!;
    const engine = new UniversalEngine(def.ruleset, { serverSeed: "s", clientSeed: "c" });
    engine.dispatch({ type: "JOIN", playerId: "p1" });
    engine.dispatch({ type: "START", playerId: "p1" });
    const legal = engine.getLegalActions("p1");
    if (legal.length === 0) return;
    const ai = new InformationSetMCTSPlayer("p1", def.ruleset, def.determinizer!, {
      iterations: 1_000_000,
      timeLimitMs: 200,
    });
    const start = Date.now();
    const move = await ai.computeNextMove(engine.getMaskedState("p1"), legal);
    expect(Date.now() - start).toBeLessThan(1500);
    expect(move?.playerId).toBe("p1");
  });
});
