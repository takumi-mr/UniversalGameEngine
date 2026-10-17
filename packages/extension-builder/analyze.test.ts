// uge-ext analyze: 読み込んだゲームを解析し、人が読む形にする
import { describe, expect, it } from "bun:test";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import tictactoe from "@engine/ext-tictactoe";
import highLow from "@engine/ext-high-low";
import {
  formatAnalysis,
  formatSweep,
  parseOptionValue,
  resolveSweep,
  runAnalysis,
} from "@engine/extension-builder/analyze";

const games = [...tictactoe, ...highLow] as AnyGameExtension[];
const match = games.find((g) => g.type === "high_low_match")!;

describe("runAnalysis", () => {
  it("1 つのゲームを解析して報告を文にする", async () => {
    const result = await runAnalysis(games, {
      config: { games: 30, skillGames: 2, mctsIterations: 30 },
    });
    if (result.kind !== "single") throw new Error("expected a single report");
    expect(result.report.type).toBe("tictactoe");
    const text = formatAnalysis(result.report);
    expect(text).toContain("tictactoe@1.0.0");
    expect(text).toContain("seat 1");
    expect(text).toContain("Skill");
  });

  it("値を省いたスイープは入力欄の部品から値を作り、表にする", async () => {
    const result = await runAnalysis(games, {
      type: "high_low_match",
      config: { games: 10 },
      sweep: { key: "targetWins" },
    });
    if (result.kind !== "sweep") throw new Error("expected a sweep");
    expect(result.report.entries.map((e) => e.value)).toEqual([1, 2, 3, 4, 5]);
    const table = formatSweep(result.report);
    expect(table.split("\n")[1]).toContain("targetWins");
    expect(table.split("\n")).toHaveLength(3 + 5);
  });

  it("知らないゲーム・入力欄の無いキーは理由つきで失敗する", async () => {
    await expect(runAnalysis(games, { type: "nope", config: {} })).rejects.toThrow(/Unknown game/);
    expect(() => resolveSweep(match, { key: "nope" })).toThrow(/targetWins/);
    expect(resolveSweep(match, { key: "nope", values: [1] })).toEqual({ key: "nope", values: [1] });
  });
});

describe("parseOptionValue", () => {
  it("JSON として読めればその値、読めなければ文字列", () => {
    expect(parseOptionValue("3")).toBe(3);
    expect(parseOptionValue("true")).toBe(true);
    expect(parseOptionValue("hard")).toBe("hard");
  });
});
