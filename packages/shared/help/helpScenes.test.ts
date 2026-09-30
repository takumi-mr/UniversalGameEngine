import { describe, expect, it } from "bun:test";
import { HELP_VIEWER_ID, type HelpTutorial } from "@engine/sdk/ui/help";
import type { AnyGameDefinition, BaseGameAction, BaseGameState } from "@engine/sdk";
import { gameRegistry } from "@engine/extension-host";
import type { TicTacToeState } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import {
  buildHelpScene,
  createHelpSceneContext,
  TutorialRunner,
} from "@engine/shared/help/helpScenes";

const tictactoe = gameRegistry.getDefinition("tictactoe") as AnyGameDefinition;
const asTTT = (s: BaseGameState) => s as TicTacToeState;
const place = (index: number, playerId = HELP_VIEWER_ID): BaseGameAction =>
  ({ type: "PLACE", index, playerId }) as BaseGameAction;

describe("createHelpSceneContext", () => {
  it("全席を you / cpu1 の順に座らせて開始し、毎回同じ局面を作る", () => {
    const ctx = createHelpSceneContext(tictactoe);
    const a = ctx.start();
    expect(a.status).toBe("PLAYING");
    expect(a.players).toEqual({ 1: HELP_VIEWER_ID, "-1": "cpu1" });
    expect(a.activePlayers).toEqual([HELP_VIEWER_ID]);
    expect(ctx.start()).toEqual(a);
  });

  it("返した状態は書き換えてよく、図解はそれを閲覧者の視点で出す", () => {
    const scene = buildHelpScene(tictactoe, {
      setup: (ctx) => {
        const s = asTTT(ctx.start());
        s.board[4] = 1;
        return s;
      },
    });
    expect(scene.viewer).toBe(HELP_VIEWER_ID);
    expect(asTTT(scene.view()).board[4]).toBe(1);
    // サーバーシードは閲覧者には見えない
    expect((scene.view() as { prngSecret?: string }).prngSecret).toBeUndefined();
  });
});

describe("TutorialRunner", () => {
  const tutorial: HelpTutorial<BaseGameState, BaseGameAction> = {
    setup: (ctx) => ctx.start(),
    steps: [
      { id: "intro" },
      {
        id: "center",
        expect: (a) => (a as { index?: number }).index === 4,
        reply: () => [place(0, "cpu1")],
      },
    ],
  };

  it("説明のステップは next で進み、手は受け付けない", () => {
    const runner = new TutorialRunner(tictactoe, tutorial);
    expect(runner.submit(place(4))).toEqual({ ok: false, kind: "no-move" });
    expect(runner.next()).toBe(true);
    expect(runner.stepIndex).toBe(1);
    // 手を求めるステップは next では進まない
    expect(runner.next()).toBe(false);
  });

  it("求めていない手・指せない手は理由つきで断り、正しい手なら応手まで進める", () => {
    const runner = new TutorialRunner(tictactoe, tutorial);
    runner.next();
    expect(runner.submit(place(3))).toEqual({ ok: false, kind: "unexpected" });
    expect(runner.submit(place(4))).toEqual({ ok: true });
    expect(asTTT(runner.view()).board).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, 0]);
    expect(runner.finished).toBe(true);
  });

  it("ルール上指せない手は explainInvalidAction の理由を返す", () => {
    const runner = new TutorialRunner(tictactoe, {
      setup: (ctx) => {
        const s = asTTT(ctx.start());
        s.board[4] = -1;
        return s;
      },
      steps: [{ id: "any", expect: () => true }],
    });
    expect(runner.submit(place(4))).toEqual({
      ok: false,
      kind: "illegal",
      rejection: { code: "OCCUPIED" },
    });
  });

  it("盤面から届いた手の playerId は閲覧者に置き換える", () => {
    const runner = new TutorialRunner(tictactoe, {
      setup: (ctx) => ctx.start(),
      steps: [{ id: "any", expect: () => true }],
    });
    expect(runner.submit(place(0, "cpu1"))).toEqual({ ok: true });
    expect(asTTT(runner.view()).board[0]).toBe(1);
  });

  it("reset で最初からやり直す", () => {
    const runner = new TutorialRunner(tictactoe, tutorial);
    runner.next();
    runner.submit(place(4));
    runner.reset();
    expect(runner.stepIndex).toBe(0);
    expect(asTTT(runner.view()).board.every((c) => c === 0)).toBe(true);
  });
});
