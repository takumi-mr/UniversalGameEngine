// packages/shared/rules/__tests__/subGameSchema.test.ts
// メタ系ルールセットの actionSchema が、subAction の検証をサブゲームのスキーマへ委譲すること
import { describe, it, expect } from "bun:test";
import "@engine/shared/GameRegistry"; // サブゲームのリゾルバを登録する
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import type { BaseGameAction } from "@engine/shared/GameRules";
import { MetaGameRuleset } from "@engine/shared/rules/MetaGameRuleset";
import { MahjongMatchRuleset } from "@engine/shared/rules/mahjong/MahjongMatchRuleset";

describe("sub-game actionSchema delegation", () => {
  const newMeta = () =>
    new UniversalEngine(MetaGameRuleset, {
      clientSeed: "c",
      serverSeed: "s",
      players: { 1: "playerA", 2: "playerB" },
      initialSubGames: [{ id: "ttt", type: "tictactoe" }],
    });

  it("MetaGame: subAction はサブゲーム（tictactoe）のスキーマで検証され、余計な項目は落ちる", () => {
    const engine = newMeta();
    const ok = engine.validateClientAction({
      type: "SUBGAME_ACTION",
      subGameId: "ttt",
      subAction: { type: "PLACE", index: 4, playerId: "attacker", extra: 1 },
      extra: 2,
    });
    expect(ok).toEqual({
      ok: true,
      action: {
        type: "SUBGAME_ACTION",
        subGameId: "ttt",
        subAction: { type: "PLACE", index: 4 } as BaseGameAction,
      },
    });

    const reject = (input: unknown) => {
      const r = engine.validateClientAction(input);
      return r.ok ? "OK" : r.message;
    };
    // サブゲームのスキーマ違反（tictactoe は index が 0〜8 の整数）
    expect(
      reject({
        type: "SUBGAME_ACTION",
        subGameId: "ttt",
        subAction: { type: "PLACE", index: "4" },
      }),
    ).toContain("subAction");
    expect(
      reject({ type: "SUBGAME_ACTION", subGameId: "ttt", subAction: { type: "PLACE", index: 9 } }),
    ).toContain("subAction");
    expect(
      reject({ type: "SUBGAME_ACTION", subGameId: "ttt", subAction: { type: "JOIN" } }),
    ).toContain("subAction");
    // 存在しないサブゲーム・subAction がオブジェクトでない
    expect(
      reject({ type: "SUBGAME_ACTION", subGameId: "nope", subAction: { type: "PLACE", index: 4 } }),
    ).toContain("Unknown sub-game");
    expect(reject({ type: "SUBGAME_ACTION", subGameId: "ttt", subAction: "PLACE" })).toContain(
      "subAction",
    );
    expect(reject({ type: "SUBGAME_ACTION", subGameId: "ttt" })).toContain("subAction");
  });

  it("MetaGame: 委譲されたスキーマを通った手は dispatch でも通り、通らない手は拒否される", () => {
    const engine = newMeta();
    const bad = engine.validateClientAction({
      type: "SUBGAME_ACTION",
      subGameId: "ttt",
      subAction: { type: "PLACE", index: "4" },
    });
    expect(bad.ok).toBe(false);

    const good = engine.validateClientAction({
      type: "SUBGAME_ACTION",
      subGameId: "ttt",
      subAction: { type: "PLACE", index: 4 },
    });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(engine.dispatch({ ...good.action, playerId: "playerA" }, { builtin: false })).toBe(
        true,
      );
    }
  });

  it("MahjongMatch: subAction は MahjongRuleset のスキーマで静的に検証される", () => {
    const engine = new UniversalEngine(MahjongMatchRuleset, {
      clientSeed: "c",
      serverSeed: "s",
      players: { 0: "p1", 1: "p2", 2: "p3", 3: "p4" },
    });
    const ok = engine.validateClientAction({
      type: "SUBGAME_ACTION",
      subAction: { type: "DISCARD", tile: "1m", timestamp: 1 },
    });
    // クライアントが subAction.timestamp を偽装しても落ちる（締切の基準は外側の timestamp）
    expect(ok).toEqual({
      ok: true,
      action: {
        type: "SUBGAME_ACTION",
        subAction: { type: "DISCARD", tile: "1m" } as BaseGameAction,
      },
    });
    expect(
      engine.validateClientAction({
        type: "SUBGAME_ACTION",
        subAction: { type: "DISCARD", tile: 1 },
      }).ok,
    ).toBe(false);
    expect(
      engine.validateClientAction({ type: "SUBGAME_ACTION", subAction: { type: "NOPE" } }).ok,
    ).toBe(false);
  });
});
