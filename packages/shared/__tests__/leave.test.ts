// packages/shared/__tests__/leave.test.ts
// エンジン組み込みの LEAVE と、対局中の JOIN の制限。
// 離脱は「アクション」として状態に入り、対局中なら敗北として解決され、リプレイで再現できる。
import { describe, it, expect } from "bun:test";
import { UniversalEngine, type InternalGameState } from "@engine/shared/UniversalEngine";
import { ReplayEngine } from "@engine/shared/ReplayEngine";
import { ReversiRuleset } from "@engine/ext-reversi/rules/ReversiRuleset";
import { ShogiRuleset } from "@engine/ext-shogi/rules/ShogiRuleset";
import { TicTacToeRuleset } from "@engine/ext-tictactoe/rules/TicTacToeRuleset";
import { HakoiriMusumeRuleset } from "@engine/ext-hakoiri-musume/rules/HakoiriMusumeRuleset";
import { CyberStrikeRuleset, BOT_ID } from "@engine/ext-cyber-strike/rules/CyberStrikeRuleset";

describe("UniversalEngine builtin LEAVE", () => {
  it("開始前の LEAVE は席を空け、着席していない人・クライアント由来は拒否する", () => {
    const engine = new UniversalEngine(ReversiRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "A" });
    engine.dispatch({ type: "JOIN", playerId: "B" });

    expect(engine.dispatch({ type: "LEAVE", playerId: "zed" })).toBe(false);
    expect(engine.dispatch({ type: "LEAVE", playerId: "A" }, { builtin: false })).toBe(false);
    expect(engine.dispatch({ type: "LEAVE", playerId: "A" })).toBe(true);
    const state = engine.getState();
    expect(state.status).toBe("WAITING");
    expect(state.players).toEqual({ 1: null, [-1]: "B" });
    expect(engine.history.map((a) => a.type as string)).toEqual(["JOIN", "JOIN", "LEAVE"]);
    // 空いた席には（開始前なので）別の人が座れる
    expect(engine.dispatch({ type: "JOIN", playerId: "C" })).toBe(true);
  });

  it("対局中の LEAVE は RESIGN として解決される（将棋）", () => {
    const engine = new UniversalEngine(ShogiRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "sente" });
    engine.dispatch({ type: "JOIN", playerId: "gote" });
    engine.dispatch({ type: "START", playerId: "sente" });

    // 手番でない側でも離脱できる
    expect(engine.dispatch({ type: "LEAVE", playerId: "gote", timestamp: 1 })).toBe(true);
    const s = engine.getState();
    expect(s.status).toBe("FINISHED");
    expect(s.resignedBy).toBe(-1);
    expect(ShogiRuleset.checkWinCondition(s).winnerIds).toEqual(["sente"]);
    // 席は空けない（第三者が座れない・記録に残る）
    expect(s.players).toEqual({ 1: "sente", [-1]: "gote" });
    expect(engine.history.at(-1)?.type as string).toBe("LEAVE");
    expect(engine.dispatch({ type: "JOIN", playerId: "stranger" })).toBe(false);
  });

  it("RESIGN が無ければ離脱した側の負けとして強制終了する（三目並べ）", () => {
    const engine = new UniversalEngine(TicTacToeRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "x" });
    engine.dispatch({ type: "JOIN", playerId: "o" });
    engine.dispatch({ type: "START", playerId: "x" });

    expect(engine.dispatch({ type: "LEAVE", playerId: "o" })).toBe(true);
    const s = engine.getState();
    expect(s.status).toBe("FINISHED");
    expect(s.message).toBe("o left the game");
    expect(s.activePlayers).toEqual([]);
    expect(s.players).toEqual({ 1: "x", [-1]: "o" });
    expect(engine.getLegalActions("x")).toEqual([]);
    // 終局後の LEAVE は席を空けるだけ（対局には影響しない）
    expect(engine.dispatch({ type: "LEAVE", playerId: "o" })).toBe(true);
    expect(engine.getState().players).toEqual({ 1: "x", [-1]: null });
    expect(engine.getState().status).toBe("FINISHED");
    expect(engine.dispatch({ type: "LEAVE", playerId: "o" })).toBe(false);
  });

  it("LEAVE を含む対局が GameRecord から再現できる", () => {
    const engine = new UniversalEngine(ReversiRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "A" });
    engine.dispatch({ type: "JOIN", playerId: "B" });
    engine.dispatch({ type: "START", playerId: "A" });
    expect(engine.dispatch(engine.getLegalActions("A")[0]!)).toBe(true);
    expect(engine.dispatch({ type: "LEAVE", playerId: "B", timestamp: 5 })).toBe(true);
    expect(engine.getState().status).toBe("FINISHED");

    const record = engine.getGameRecord("g");
    expect(record.actions.map((a) => a.type as string)).toEqual([
      "JOIN",
      "JOIN",
      "START",
      "PLACE_PIECE",
      "LEAVE",
    ]);
    const replay = new ReplayEngine(ReversiRuleset, {
      ...record,
      finalServerSeed: (engine.getState() as InternalGameState).prngSecret,
    });
    expect(replay.verify(record)).toBe(true);
    expect(replay.getState().status).toBe("FINISHED");
  });
});

describe("UniversalEngine JOIN during PLAYING", () => {
  it("誰かが着席済みの対局中の空席には座れない（途中参加の禁止）", () => {
    // 2 人ゲームで片方だけ着席したまま無理やり開始した状況（空席がある PLAYING）
    const engine = new UniversalEngine(ReversiRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "A" });
    engine.dispatch({ type: "START", playerId: "A" });
    expect(engine.getState().status).toBe("PLAYING");
    expect(engine.getState().players).toEqual({ 1: "A", [-1]: null });

    expect(engine.dispatch({ type: "JOIN", playerId: "B" })).toBe(false);
    expect(engine.dispatch({ type: "JOIN", playerId: "B", slot: "-1" })).toBe(false);
    expect(engine.getState().players).toEqual({ 1: "A", [-1]: null });
    expect(engine.history.map((a) => a.type as string)).toEqual(["JOIN", "START"]);
  });

  it("初期状態から PLAYING で誰も座っていないパズルには最初の 1 人が座れる", () => {
    const engine = new UniversalEngine(HakoiriMusumeRuleset, {});
    expect(engine.getState().status).toBe("PLAYING");
    expect(engine.dispatch({ type: "JOIN", playerId: "solo" })).toBe(true);
    expect(engine.getState().players).toEqual({ 1: "solo" });
  });

  it("ルールセットが JOIN を受け付けるゲームでは対局中でも座れる（CyberStrike の CPU 交代）", () => {
    const engine = new UniversalEngine(CyberStrikeRuleset, {});
    engine.dispatch({ type: "JOIN", playerId: "alice" });
    engine.dispatch({ type: "START", playerId: "alice", timestamp: 1 });
    expect(engine.getState().status).toBe("PLAYING");
    expect(engine.getState().botId).toBe(BOT_ID);

    expect(engine.dispatch({ type: "JOIN", playerId: "bob", timestamp: 2 })).toBe(true);
    expect(engine.getState().botId).toBeNull();
    expect(engine.getState().players).toEqual({ "0": "alice", "1": "bob" });
  });
});
