// SDK の README に載せているレシピ（全員が同時に伏せて選び、そろったら開く）が正しく動くこと。
// README のコードはこのファイルの中身と同じでなければならない（下の最後のテストが照合する）
import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defineGame, type AnyGameDefinition, type Secret } from "@engine/sdk";
import { SDK_PACKAGE_NAME } from "@engine/sdk/extension/bundle";
import { runGameConformance } from "@engine/shared/conformance/gameConformance";
import { createTestMatch, SPECTATOR } from "@engine/extension-builder/testing";
import {
  ROUNDS,
  SealedDeterminizer,
  SealedRuleset,
} from "@engine/extension-builder/recipes/sealedPicks";

const def = defineGame({
  type: "sealed_picks",
  version: "1.0.0",
  name: "Sealed Picks",
  ruleset: SealedRuleset,
  determinizer: SealedDeterminizer,
  minPlayers: 2,
  maxPlayers: 3,
  description: "",
  emoji: "🂠",
}) as unknown as AnyGameDefinition;

describe("レシピ: 全員が同時に伏せて選び、そろったら開く", () => {
  it("適合性テスト（開始の人数・決定化・見える範囲を含む）を通る", () => {
    const report = runGameConformance(def);
    expect(report.checks.filter((c) => !c.ok)).toEqual([]);
    expect(report.checks.map((c) => c.name)).toContain("determinizer");
    expect(report.visibility?.secret).toEqual([{ path: "picks.{player}", audience: ["owner"] }]);
    expect(report.notes).toEqual([]);
  });

  it("2 人で始まり、伏せた選択は本人にだけ見え、手も他の人に配られない", () => {
    const match = createTestMatch(SealedRuleset, { players: ["a", "b"] });
    expect(match.state.flow.playOrder).toEqual(["a", "b"]);
    match.act("a", { type: "PICK", value: 3 });
    expect(match.view("a").picks.a).toBe(3 as unknown as Secret<number>);
    expect(match.view("b").picks.a).toBe("?" as unknown as Secret<number>);
    expect(match.view(SPECTATOR).picks.a).toBe("?" as unknown as Secret<number>);
    expect(match.actionSeenBy(match.history.at(-1)!, "b")).toBeNull();
    // 指した人はもう手番ではない
    expect(match.tryAct("a", { type: "PICK", value: 1 })).toMatchObject({
      ok: false,
      rejection: { code: "NOT_YOUR_TURN" },
    });
  });

  it("そろったら開いて精算し、次のラウンドへ。重なった数は点にならない", () => {
    const match = createTestMatch(SealedRuleset, { players: ["a", "b", "c"] });
    match.act("a", { type: "PICK", value: 3 }).act("b", { type: "PICK", value: 3 });
    match.act("c", { type: "PICK", value: 2 });
    expect(match.state.revealed).toEqual([{ a: 3, b: 3, c: 2 }]);
    expect(match.state.scores).toEqual({ a: 0, b: 0, c: 2 });
    expect(match.state.round).toBe(2);
    expect(match.state.picks).toEqual({});
    expect(match.activePlayers).toEqual(["a", "b", "c"]);
  });

  it("最後のラウンドの後に終局し、勝者が決まる（終局した後の状態でも勝敗が取れる）", () => {
    const match = createTestMatch(SealedRuleset, { players: ["a", "b"] });
    for (let round = 0; round < ROUNDS; round++) {
      match.act("a", { type: "PICK", value: 3 }).act("b", { type: "PICK", value: 1 });
    }
    expect(match.finished).toBe(true);
    expect(match.result).toMatchObject({ isFinished: true, winnerIds: ["a"] });
    expect(() => match.verifyReplay()).not.toThrow();
  });

  it("SDK の README（npm 版）に載せているコードは、このレシピと同じ", async () => {
    const readme = await readFile(
      join(import.meta.dir, "..", "..", "sdk", "README.npm.md"),
      "utf8",
    );
    const block = /<!-- recipe:sealed-picks -->\s*```ts\n([\s\S]*?)```/.exec(readme)?.[1];
    expect(block).toBeDefined();
    const source = await readFile(join(import.meta.dir, "sealedPicks.ts"), "utf8");
    expect(block!.replace(/\r\n/g, "\n")).toBe(
      source.replace(/\r\n/g, "\n").replaceAll('"@engine/sdk"', `"${SDK_PACKAGE_NAME}"`),
    );
  });
});
