// extensions/novel/rules/NovelRuleset.test.ts
import { describe, it, expect } from "bun:test";
import { NovelRuleset, checkCircuitConnected } from "./NovelRuleset";
import type { EnhancedScenarioNode } from "./types";

const testScenario: Record<string, EnhancedScenarioNode> = {
  start: {
    type: "text",
    speaker: "Guide",
    text: "Welcome to the adventure!",
    next: "choice1",
  },
  choice1: {
    type: "choice",
    choices: [
      {
        text: "Go Left",
        next: "left_path",
        actions: [{ type: "set", flag: "path", value: "left" }],
      },
      {
        text: "Go Right",
        next: "right_path",
        actions: [{ type: "set", flag: "path", value: "right" }],
      },
    ],
  },
  left_path: { type: "text", text: "You see a dragon.", next: "check_strength" },
  right_path: { type: "text", text: "You see a treasure chest.", next: "end" },
  check_strength: {
    type: "condition",
    if: "strength > 10",
    then: "win_fight",
    else: "lose_fight",
  },
  win_fight: { type: "end", message: "You defeated the dragon!" },
  lose_fight: { type: "end", message: "The dragon ate you." },
  end: { type: "end", message: "You found the treasure!" },
};

describe("NovelRuleset", () => {
  it("後方互換性: シンプルシナリオの進行と選択肢による分岐が動作する", () => {
    let state = NovelRuleset.getInitialState({
      scenario: testScenario,
      initialFlags: { strength: 5 },
      players: { "1": "playerA" },
    });

    expect(state.currentNodeId).toBe("start");

    // NEXT
    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: "playerA" });
    expect(state.currentNodeId).toBe("choice1");

    // SELECT (Go Left)
    state = NovelRuleset.reduce(state, {
      type: "SELECT",
      choiceIndex: 0,
      playerId: "playerA",
    });
    expect(state.currentNodeId).toBe("left_path");
    expect(state.flags.path).toBe("left");

    // NEXT -> condition -> lose_fight
    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: "playerA" });
    expect(state.currentNodeId).toBe("lose_fight");
    expect(state.status).toBe("FINISHED");
    expect(state.message).toBe("The dragon ate you.");
  });

  it("後方互換性: フラグ状態により条件ノードで分岐する", () => {
    let state = NovelRuleset.getInitialState({
      scenario: testScenario,
      initialFlags: { strength: 15 },
      players: { "1": "playerA" },
    });

    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: "playerA" });
    state = NovelRuleset.reduce(state, {
      type: "SELECT",
      choiceIndex: 0,
      playerId: "playerA",
    });
    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: "playerA" });

    expect(state.currentNodeId).toBe("win_fight");
    expect(state.status).toBe("FINISHED");
    expect(state.message).toBe("You defeated the dragon!");
  });

  it("本格SFホラーシナリオ（EVE Protocol）が初期化され、第1章から進行できる", () => {
    let state = NovelRuleset.getInitialState({ players: { "1": "reina" } });

    expect(state.currentNodeId).toBe("start");
    expect(state.chapter).toBe("Chapter 1: 亡霊のコミット");
    expect(state.sanity).toBe(80);
    expect(state.syncRate).toBe(20);

    // テキストを進める
    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: "reina" });
    expect(state.currentNodeId).toBe("c1_01");
    expect(state.log.length).toBeGreaterThan(1);
  });

  it("波形同期ミニゲームが動作し、チューニングと提出ができる", () => {
    let state = NovelRuleset.getInitialState({
      startNodeId: "c2_waveform_game",
      players: { "1": "reina" },
    });

    expect(state.activeMinigame).not.toBeNull();
    expect(state.activeMinigame?.type).toBe("waveform");

    // チューニング操作
    state = NovelRuleset.reduce(state, {
      type: "WAVEFORM_TUNE",
      param: "freq",
      delta: 1,
      playerId: "reina",
    });
    if (state.activeMinigame?.type === "waveform") {
      expect(state.activeMinigame.currentFreq).toBe(2);
    }

    // 提出
    state = NovelRuleset.reduce(state, {
      type: "WAVEFORM_SUBMIT",
      playerId: "reina",
    });
    expect(state.activeMinigame).toBeNull();
    // 成功または失敗ノードへ遷移
    expect(["c2_waveform_success", "c2_waveform_fail"]).toContain(state.currentNodeId);
  });

  it("サーキット判定ロジックが正しく連結を評価できる", () => {
    // 完全に繋がった4x4のダミーグリッド
    // 0(右/下) -> 1(左/右) -> 2(左/右) -> 3(左/下) -> 7(上/下) -> 11(上/下) -> 15(上/左)
    const connectedGrid = new Array(16).fill(0);
    connectedGrid[0] = 6; // 右+下
    connectedGrid[1] = 10; // 左+右
    connectedGrid[2] = 10; // 左+右
    connectedGrid[3] = 12; // 左+下
    connectedGrid[7] = 5; // 上+下
    connectedGrid[11] = 5; // 上+下
    connectedGrid[15] = 9; // 上+左

    expect(checkCircuitConnected(connectedGrid, 4)).toBe(true);

    // 途切れているグリッド
    const brokenGrid = new Array(16).fill(0);
    expect(checkCircuitConnected(brokenGrid, 4)).toBe(false);
  });

  it("actionSchema で全合法手が正しくバリデートされる", () => {
    const state = NovelRuleset.getInitialState({ players: { "1": "reina" } });
    const legalActions = NovelRuleset.getLegalActions(state, "reina");

    expect(legalActions.length).toBeGreaterThan(0);
    const schema =
      typeof NovelRuleset.actionSchema === "function"
        ? NovelRuleset.actionSchema(state)
        : NovelRuleset.actionSchema;
    for (const a of legalActions) {
      expect(NovelRuleset.isValidAction(state, a)).toBe(true);
      const parsed = schema?.safeParse(a);
      expect(parsed?.success).toBe(true);
    }
  });
});
