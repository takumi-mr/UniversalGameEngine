// 盤面のロジック（フレームワークに依存しない部分）。Vue 版・React 版はこれを包むだけなので、挙動はここで固定する
import { describe, expect, it, mock } from "bun:test";
import type { BaseGameState } from "@engine/sdk/GameRules";
import {
  canAct,
  createSelectAndMove,
  isHintOf,
  legalActionsOf,
  outgoingAction,
  sessionOf,
  type SelectAndMoveState,
} from "@engine/sdk/ui/session";

interface Move {
  type: "MOVE" | "RESIGN";
  playerId: string;
  from?: number;
  to?: number;
}

const state = (over: Partial<BaseGameState> = {}): BaseGameState =>
  ({
    status: "PLAYING",
    players: { "1": "alice", "-1": "bob" },
    activePlayers: ["alice"],
    ...over,
  }) as BaseGameState;

describe("sessionOf / legalActionsOf", () => {
  it("着席・手番・ロールを state から決め、合法手はルールセットから取る", () => {
    const getLegalActions = mock(() => [{ type: "RESIGN", playerId: "alice" } as Move]);
    const input = { state: state(), myPlayerId: "alice" };
    const session = sessionOf<BaseGameState, Move>(input);
    expect(session).toEqual({
      isPlayer: true,
      isPlaying: true,
      isMyTurn: true,
      myRole: "1",
      hint: undefined,
    });
    // sessionOf だけでは合法手を計算しない
    expect(getLegalActions).not.toHaveBeenCalled();
    expect(legalActionsOf(input, session, { getLegalActions })).toEqual([
      { type: "RESIGN", playerId: "alice" },
    ]);
    expect(getLegalActions).toHaveBeenCalledWith(input.state, "alice");
  });

  it("観戦者・手番でない人・終局後は合法手が空で、ルールセットを呼ばない", () => {
    const getLegalActions = mock(() => [] as Move[]);
    for (const input of [
      { state: state(), myPlayerId: "carol" },
      { state: state(), myPlayerId: "bob" },
      { state: state({ status: "FINISHED" }), myPlayerId: "alice" },
    ]) {
      const session = sessionOf<BaseGameState, Move>(input);
      expect(session.isMyTurn).toBe(false);
      expect(legalActionsOf(input, session, { getLegalActions })).toEqual([]);
    }
    expect(sessionOf({ state: state(), myPlayerId: "carol" }).isPlayer).toBe(false);
    expect(getLegalActions).not.toHaveBeenCalled();
  });

  it("players を持たないゲームは誰でも操作できる", () => {
    const session = sessionOf({
      state: state({ players: undefined, activePlayers: ["x"] }),
      myPlayerId: "x",
    });
    expect(session).toMatchObject({ isPlayer: true, isMyTurn: true, myRole: undefined });
  });

  it("send は観戦者なら送らず、着席していれば playerId を付ける", () => {
    expect(outgoingAction({ isPlayer: false }, "carol", { type: "RESIGN" })).toBeUndefined();
    expect(outgoingAction<Move>({ isPlayer: true }, "alice", { type: "RESIGN" })).toEqual({
      type: "RESIGN",
      playerId: "alice",
    });
  });

  it("can / isHint", () => {
    const moves: Move[] = [{ type: "MOVE", playerId: "a", from: 1, to: 2 }];
    expect(canAct(moves, (m) => m.to === 2)).toBe(true);
    expect(canAct(moves, (m) => m.to === 3)).toBe(false);
    expect(isHintOf<Move>(undefined, () => true)).toBe(false);
    expect(isHintOf(moves[0], (m) => m.from === 1)).toBe(true);
  });
});

describe("createSelectAndMove", () => {
  const moves = (list: Omit<Move, "playerId">[]) => list.map((m) => ({ ...m, playerId: "a" }));

  it("選ぶ → 移動先 → 送信。状態が変わるたびに subscribe を呼ぶ", () => {
    const legal = moves([
      { type: "MOVE", from: 8, to: 16 },
      { type: "MOVE", from: 9, to: 17 },
      { type: "RESIGN" },
    ]);
    const send = mock((_: Move) => {});
    const sm = createSelectAndMove(() => legal, send);
    const listener = mock(() => {});
    const off = sm.subscribe(listener);

    expect(sm.isSelectable(8)).toBe(true);
    expect(sm.isSelectable(10)).toBe(false);
    sm.click(10);
    expect(listener).not.toHaveBeenCalled();
    sm.click(8);
    expect(sm.getState().selected).toBe(8);
    expect(sm.isTarget(16)).toBe(true);
    expect(sm.isTarget(17)).toBe(false);
    sm.click(9); // 別の駒に切り替え
    expect(sm.getState().selected).toBe(9);
    sm.click(17);
    expect(send).toHaveBeenCalledWith(legal[1]);
    expect(sm.getState()).toEqual({ selected: null, pending: null });
    expect(listener).toHaveBeenCalledTimes(3);
    off();
    sm.click(8);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("同じ from/to に複数の手があれば pending にし、choose で送る。pending 中のクリックは無視", () => {
    const legal = moves([
      { type: "MOVE", from: 1, to: 9 },
      { type: "MOVE", from: 1, to: 9 },
    ]);
    const send = mock((_: Move) => {});
    const sm = createSelectAndMove(() => legal, send);
    sm.click(1);
    sm.click(9);
    expect(sm.getState().pending).toEqual(legal);
    sm.click(1);
    expect(sm.getState().pending).toEqual(legal);
    sm.choose(legal[1]!);
    expect(send).toHaveBeenCalledWith(legal[1]);
    expect(sm.getState()).toEqual({ selected: null, pending: null });
  });

  it("store を渡すと状態をそこに置く（外から書き換えた値も読む）", () => {
    let held: SelectAndMoveState<Move> = { selected: null, pending: null };
    const sm = createSelectAndMove(
      () => moves([{ type: "MOVE", from: 1, to: 2 }]),
      () => {},
      {
        get: () => held,
        set: (next) => (held = next),
      },
    );
    sm.click(1);
    expect(held.selected).toBe(1);
    held = { selected: null, pending: null };
    expect(sm.isTarget(2)).toBe(false);
    expect(sm.getState()).toBe(held);
  });
});
