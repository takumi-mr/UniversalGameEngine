// extensions/novel/rules/NovelRuleset.test.ts
import { describe, it, expect } from "bun:test";
import { NovelRuleset, checkCircuitConnected } from "./NovelRuleset";
import { resolveLocaleText, type EnhancedScenarioNode } from "./types";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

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
    expect(resolveLocaleText(state.chapter, "ja")).toBe("Chapter 1: 亡霊のコミット");
    expect(resolveLocaleText(state.chapter, "en")).toBe("Chapter 1: Ghost Commit");
    expect(state.sanity).toBe(80);
    expect(state.syncRate).toBe(20);

    // テキストを進める
    state = NovelRuleset.reduce(state, { type: "NEXT", playerId: "reina" });
    expect(state.currentNodeId).toBe("c1_01");
    expect(state.log.length).toBeGreaterThan(1);
  });

  it("多言語対応: 日本語と英語でテキストを取得でき、SET_LOCALE アクションで切り替えられる", () => {
    let state = NovelRuleset.getInitialState({
      initialLocale: "ja",
      players: { "1": "reina" },
    });
    expect(state.locale).toBe("ja");

    const node = state.scenario[state.currentNodeId];
    expect(resolveLocaleText(node.speaker, "ja")).toBe("神代 玲奈");
    expect(resolveLocaleText(node.speaker, "en")).toBe("Reina Kamishiro");
    expect(resolveLocaleText(node.text, "en")).toContain("2:34 AM");

    // 英語へ切り替え
    state = NovelRuleset.reduce(state, { type: "SET_LOCALE", locale: "en", playerId: "reina" });
    expect(state.locale).toBe("en");

    // 終局時メッセージの英語切り替え
    const endState = NovelRuleset.getInitialState({
      startNodeId: "ending_true_final",
      initialLocale: "en",
      players: { "1": "reina" },
    });
    expect(endState.message).toContain("Symbiosis Protocol");
  });

  it("波形同期ミニゲームが動作し、チューニングと提出ができる", () => {
    let state = NovelRuleset.getInitialState({
      startNodeId: "c2_waveform_game",
      players: { "1": "reina" },
    });

    expect(state.activeMinigame).not.toBeNull();
    expect(state.activeMinigame?.type).toBe("waveform");

    state = NovelRuleset.reduce(state, {
      type: "WAVEFORM_TUNE",
      param: "freq",
      delta: 1,
      playerId: "reina",
    });
    if (state.activeMinigame?.type === "waveform") {
      expect(state.activeMinigame.currentFreq).toBe(2);
    }

    state = NovelRuleset.reduce(state, {
      type: "WAVEFORM_SUBMIT",
      playerId: "reina",
    });
    expect(state.activeMinigame).toBeNull();
    expect(["c2_waveform_success", "c2_waveform_fail"]).toContain(state.currentNodeId);
  });

  it("サーキット判定ロジックが正しく連結を評価できる", () => {
    const connectedGrid = new Array(16).fill(0);
    connectedGrid[0] = 6;
    connectedGrid[1] = 10;
    connectedGrid[2] = 10;
    connectedGrid[3] = 12;
    connectedGrid[7] = 5;
    connectedGrid[11] = 5;
    connectedGrid[15] = 9;

    expect(checkCircuitConnected(connectedGrid, 4)).toBe(true);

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

    // SET_LOCALE もスキーマを通る
    expect(schema?.safeParse({ type: "SET_LOCALE", locale: "en" })?.success).toBe(true);
  });

  it("既定の初期状態は席が空いていて、ホストの JOIN で着席したユーザーが操作できる", () => {
    const initial = NovelRuleset.getInitialState();
    expect(initial.players).toEqual({ "1": null });
    expect(initial.activePlayers).toEqual([]);

    const engine = new UniversalEngine(NovelRuleset, {});
    expect(engine.dispatch({ type: "JOIN", playerId: "user-1" })).toBe(true);
    engine.dispatch({ type: "START", playerId: "user-1" });
    expect(engine.getState().players).toEqual({ "1": "user-1" });
    expect(engine.getState().activePlayers).toEqual(["user-1"]);

    const before = engine.getState().currentNodeId;
    expect(engine.dispatch({ type: "NEXT", playerId: "user-1" })).toBe(true);
    expect(engine.getState().currentNodeId).not.toBe(before);

    // RESTART 後も着席したまま操作できる
    expect(engine.dispatch({ type: "RESTART", playerId: "user-1" })).toBe(true);
    expect(engine.getState().players).toEqual({ "1": "user-1" });
    expect(engine.getState().activePlayers).toEqual(["user-1"]);
  });
});
