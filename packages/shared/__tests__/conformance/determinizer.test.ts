// 決定化（GameDefinition.determinizer）を持つ拡張機能が、探索 AI との契約を満たしているか:
// エンジンのマスク済みの状態から作った決定化状態で、
// - そのプレイヤーの合法手が本物の局面と同じ（見えている情報は変えない）
// - 合法手を reduce に渡しても例外にならない（Secret の包みが戻っていて、ルールがそのまま動く）
import { describe, expect, it } from "bun:test";
import { gameRegistry, installedExtensions } from "@engine/extension-host";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { createSearchRng } from "@engine/shared/ai/searchUtils";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";

const withDeterminizer = installedExtensions.filter((ext) => ext.determinizer);

const strip = (actions: BaseGameAction[]) =>
  actions.map(({ timestamp: _t, ...rest }) => JSON.stringify(rest)).sort();

describe("決定化", () => {
  it("決定化を持つ拡張機能がある", () => {
    expect(withDeterminizer.length).toBeGreaterThan(0);
  });

  it.each(withDeterminizer.map((ext) => [ext.type] as const))(
    "%s: 決定化状態で自分の合法手が変わらず、その手でルールが進む",
    (type) => {
      const def = gameRegistry.getDefinition(type)!;
      const rng = createSearchRng(7);
      const engine = new UniversalEngine<BaseGameState, BaseGameAction>(def.ruleset, {
        serverSeed: "s",
        clientSeed: "c",
      });
      const ids = Array.from({ length: Math.max(def.minPlayers, 2) }, (_, i) => `p${i + 1}`);
      for (const id of ids) engine.dispatch({ type: "JOIN", playerId: id });
      engine.dispatch({ type: "START", playerId: ids[0] });

      let checked = 0;
      for (let step = 0; step < 30 && engine.getState().status === "PLAYING"; step++) {
        for (const viewer of ids) {
          const legal = engine.getLegalActions(viewer);
          if (!engine.hasHiddenInformationFor(viewer)) continue;
          const determinized = def.determinizer!.determinize(
            engine.getMaskedState(viewer),
            viewer,
            rng,
          );
          expect(strip(def.ruleset.getLegalActions(determinized, viewer))).toEqual(strip(legal));
          for (const action of legal) {
            expect(() => def.ruleset.reduce(determinized, action, rng)).not.toThrow();
          }
          checked++;
        }
        // 実際の局面を 1 手進める
        const actor = (engine.getState().activePlayers ?? []).find(
          (id) => engine.getLegalActions(id).length > 0,
        );
        if (!actor) break;
        const actions = engine.getLegalActions(actor);
        engine.dispatch(actions[Math.floor(rng.nextFloat() * actions.length)], { builtin: false });
      }
      expect(checked).toBeGreaterThan(0);
    },
  );
});
