// reduce が受け取った状態をそのまま返す（変化なしの手）とき、エンジンは凍結済みのその状態を書き換えない。
// クライアントの予測エンジンはマスク済みの状態（prngSecret なし）を読み込むので、nonce の同期で状態が作り直されず、
// 以前は version / hash の書き込みで TypeError になっていた（CyberStrike の「ティックが進まない TICK」）
import { describe, expect, it } from "bun:test";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk";
import { UniversalEngine, type InternalGameState } from "@engine/shared/UniversalEngine";

interface NoopState extends BaseGameState {
  count: number;
}
type NoopAction = BaseGameAction & { type: "NOOP" | "INC" };

const NoopRuleset: GameRuleset<NoopState, NoopAction> = {
  getInitialState: () => ({ status: "PLAYING", count: 0 }),
  usesRng: false,
  isValidAction: (state) => state.status === "PLAYING",
  // NOOP は受け取った状態をそのまま返す（純粋関数としては正しい）
  reduce: (state, action) => (action.type === "INC" ? { ...state, count: state.count + 1 } : state),
  checkWinCondition: () => ({ isFinished: false }),
  getLegalActions: () => [{ type: "NOOP" }, { type: "INC" }],
};

describe("reduce が同じ状態を返すとき", () => {
  it("マスク済みの状態（prngSecret なし）を読み込んだエンジンでも dispatch できる", () => {
    const server = new UniversalEngine(NoopRuleset, { serverSeed: "s", clientSeed: "c" });
    const masked = structuredClone(server.getState()) as NoopState & InternalGameState;
    delete masked.prngSecret;

    const client = new UniversalEngine(NoopRuleset, {});
    client.loadState(masked);
    const before = client.getState().version ?? 0;

    expect(client.dispatch({ type: "NOOP", playerId: "p1" })).toBe(true);
    expect(client.getState().version).toBe(before + 1);
    expect(client.getState().hash).toBeTruthy();
    expect(client.dispatch({ type: "INC", playerId: "p1" })).toBe(true);
    expect(client.getState().count).toBe(1);
  });
});
