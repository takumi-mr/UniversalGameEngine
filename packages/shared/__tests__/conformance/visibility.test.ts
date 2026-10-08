// 見える範囲の一覧（conformance/visibility.ts）: どの項目が平文で全員に届き、どれが Secret で誰に見えるか
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  createSecret,
  defineFlowRuleset,
  defineGame,
  type AnyGameDefinition,
  type BaseGameAction,
  type FlowState,
} from "@engine/sdk";
import { gameRegistry } from "@engine/extension-host";
import { runGameConformance } from "@engine/shared/conformance/gameConformance";
import { formatVisibility, VisibilityCollector } from "@engine/shared/conformance/visibility";

describe("VisibilityCollector", () => {
  it("平文の項目と Secret（と誰に見えるか）を分け、プレイヤー ID・席・配列の添字をまとめる", () => {
    const c = new VisibilityCollector();
    c.collect(
      {
        status: "PLAYING",
        players: { "1": "alice", "2": "bob" },
        board: [
          [0, 1],
          [1, 0],
        ],
        hands: { alice: createSecret([1, 2], ["alice"]), bob: createSecret([3], ["bob"]) },
        bids: { "1": createSecret(5, ["alice"]) },
        deck: createSecret([4, 5], []),
        reveal: createSecret("x", ["*"]),
        shared: createSecret(1, ["alice", "bob"]),
        scores: { alice: 1, bob: 2 },
        lastMove: null,
      },
      ["alice", "bob"],
    );
    // 別の局面では lastMove に中身がある（null だった項目は中身の方だけを出す）
    c.collect({ players: { "1": "alice", "2": "bob" }, lastMove: { x: 1, y: 2 } }, [
      "alice",
      "bob",
    ]);
    const report = c.report();
    expect(report.public).toEqual(["board[]", "lastMove.x", "lastMove.y", "scores.{player}"]);
    expect(report.secret).toEqual([
      { path: "bids.{seat}", audience: ["owner"] },
      { path: "deck", audience: ["nobody"] },
      { path: "hands.{player}", audience: ["owner"] },
      { path: "reveal", audience: ["everyone"] },
      { path: "shared", audience: ["some"] },
    ]);
    expect(report.suspicious).toEqual([]);
  });

  it("秘密にしそうな名前の項目が平文で届いていたら注意を出す", () => {
    const c = new VisibilityCollector();
    c.collect({ hands: { alice: [1, 2] }, solution: [3], handSize: 5 }, ["alice"]);
    const report = c.report();
    expect(report.suspicious).toEqual(["hands.{player}", "solution"]);
    const text = formatVisibility(report).join("\n");
    expect(text).toContain("hands.{player}   ⚠");
    expect(text).not.toContain("handSize   ⚠");
  });
});

describe("runGameConformance の報告", () => {
  it("適合性テストの報告に見える範囲が載り、ok には影響しない", () => {
    const def = gameRegistry.getDefinition("tictactoe")!;
    const report = runGameConformance(def);
    expect(report.ok).toBe(true);
    expect(report.visibility?.public).toContain("board");
    expect(report.visibility?.secret).toEqual([]);
  });

  it("手札を Secret で包んだゲーム（ババ抜き）は、手札が本人にだけ見える", () => {
    const report = runGameConformance(gameRegistry.getDefinition("old_maid")!);
    expect(report.visibility?.secret.find((s) => s.path === "hands.{player}")?.audience).toContain(
      "owner",
    );
    expect(report.visibility?.suspicious).toEqual([]);
  });
});

describe("作者への知らせ・開始の検査", () => {
  it("隠し情報があって決定化が無いゲームには NO_DETERMINIZER を知らせ、決定化があれば知らせない", () => {
    const oldMaid = runGameConformance(gameRegistry.getDefinition("old_maid")!);
    expect(oldMaid.ok).toBe(true);
    expect(oldMaid.notes?.map((n) => n.code)).toEqual(["NO_DETERMINIZER"]);
    expect(oldMaid.notes?.[0]?.message).toContain("hands.{player}");

    const daifugo = runGameConformance(gameRegistry.getDefinition("daifugo")!);
    expect(daifugo.notes).toEqual([]);
    const tictactoe = runGameConformance(gameRegistry.getDefinition("tictactoe")!);
    expect(tictactoe.notes).toEqual([]);
  });

  it("GameDefinition.minPlayers の人数で開始できないと start が落ちる", () => {
    // 3 席あり、全席がそろうまで開始しないヘルパーのルールに、minPlayers 2 を宣言した定義
    const ruleset = defineFlowRuleset<FlowState, BaseGameAction & { type: "GO" }>({
      setup: () => ({ status: "WAITING", players: { "1": null, "2": null, "3": null } }),
      actionSchema: z.object({ type: z.literal("GO") }),
      turn: { maxMoves: 1 },
      moves: { GO: { enumerate: () => [{ type: "GO" }], apply: (s) => s } },
      checkWinCondition: () => ({ isFinished: false }),
    });
    const def = defineGame({
      type: "start_mismatch",
      version: "1.0.0",
      name: "Start mismatch",
      ruleset,
      minPlayers: 2,
      maxPlayers: 3,
      description: "",
      emoji: "?",
    });
    // ゲームごとの型はレジストリと同じく基底の型で扱う（登録時と同じ型の消し方）
    const report = runGameConformance(def as unknown as AnyGameDefinition);
    const start = report.checks.find((c) => c.name === "start");
    expect(start?.ok).toBe(false);
    expect(start?.detail).toContain("2 players joined and START was refused");
    expect(report.ok).toBe(false);
  });
});
