// packages/shared/rules/__tests__/actionSchema.test.ts
//
// actionSchema を持つ全ルールセットについて、getLegalActions が返す手がそのスキーマを通り、
// かつスキーマが項目を落とさない（= reduce が使う項目をスキーマが知っている）ことを確認する。
// AI の着手も dispatchAction でスキーマを通るので、ここが落ちると AI が指せなくなる。
import { describe, it, expect } from "bun:test";
import { gameRegistry } from "@engine/shared/GameRegistry";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import type { BaseGameAction } from "@engine/shared/GameRules";
import { resolveActionSchema } from "@engine/shared/utils/validateClientAction";

/** サーバーが付与する項目を落とす（クライアントから届く形にする）。メタ系の subAction も同様に落とす */
const clientShape = (action: BaseGameAction): BaseGameAction => {
  const copy: BaseGameAction & { subAction?: BaseGameAction } = { ...action };
  delete copy.playerId;
  delete copy.timestamp;
  if (copy.subAction) copy.subAction = clientShape(copy.subAction);
  return copy;
};

const newEngine = (def: NonNullable<ReturnType<typeof gameRegistry.getDefinition>>) => {
  const playerCount = def.maxPlayers || def.minPlayers;
  const playerIds = Array.from({ length: playerCount }, (_, i) => `player-${i + 1}`);
  const engine = new UniversalEngine(def.ruleset, {
    clientSeed: "c",
    serverSeed: "s",
    players: playerIds,
    playerIds,
  });
  return { engine, playerIds };
};

describe("Ruleset actionSchema", () => {
  const withSchema = gameRegistry
    .getAllDefinitions()
    .map((d) => gameRegistry.getDefinition(d.type)!)
    .filter((d) => d.ruleset.actionSchema);

  it("登録済みの全ルールセットが actionSchema を持つ（新しいゲームを追加したら必ず書く）", () => {
    const missing = gameRegistry
      .getAllDefinitions()
      .filter((d) => !gameRegistry.getDefinition(d.type)!.ruleset.actionSchema)
      .map((d) => d.type);
    expect(missing).toEqual([]);
  });

  for (const def of withSchema) {
    it(`${def.name} (${def.type}): getLegalActions の全手がスキーマを通り、項目が落ちない`, () => {
      const { engine, playerIds } = newEngine(def);
      for (const pid of playerIds) engine.dispatch({ type: "JOIN", playerId: pid });
      engine.dispatch({ type: "START", playerId: playerIds[0] });

      let seen = 0;
      let checked = 0;
      for (let step = 0; step < 40; step++) {
        const state = engine.getState();
        if (state.status === "FINISHED") break;
        const active = state.activePlayers?.length ? state.activePlayers : playerIds;
        let next: BaseGameAction | null = null;
        for (const pid of active) {
          const legal = engine.getLegalActions(pid);
          for (const action of legal) {
            seen++;
            // 手を列挙できないゲーム（Wordle の GUESS）は手番検出のために不完全な手を返すので、
            // ルールセット自身が合法と認める手だけを検証する
            if (!def.ruleset.isValidAction(engine.getState(), action)) continue;
            const input = clientShape(action);
            const result = engine.validateClientAction(input);
            if (!result.ok) {
              throw new Error(`${def.type}: ${JSON.stringify(input)} rejected: ${result.message}`);
            }
            expect(result.action).toEqual(input);
            checked++;
          }
          if (legal.length > 0 && !next) next = legal[step % legal.length]!;
        }
        if (!next) break;
        engine.dispatch(next);
      }
      // getLegalActions が何も返さないゲーム（サンドボックス等）は検証できないので、それ以外は 1 手以上を確認する
      if (seen > 0) expect(checked).toBeGreaterThan(0);
    });
  }

  it("スキーマは playerId / timestamp をクライアントから受け取らない（サーバーが付ける）", () => {
    for (const def of withSchema) {
      const schema = resolveActionSchema(def.ruleset, newEngine(def).engine.getState())!;
      const r = schema.safeParse({
        type: "RESIGN",
        playerId: "attacker",
        timestamp: 1,
      });
      // RESIGN を持たないルールセットは失敗してよい。通った場合は playerId が落ちていること
      if (r.success) expect(r.data).toEqual({ type: "RESIGN" });
    }
  });
});
