// ルールの単体テスト（vitest）。ヘルパーで書いたルールセットも普通の GameRuleset なので、エンジンなしで直接呼べる。
// エンジン込みの確認（決定論・スキーマ・マスク・ヘルプなど）は `npm run check`（uge-ext check）が行う。
import { describe, expect, it } from "vitest";
import type { IGameRNG } from "@takumi-mr/uge-sdk";
import {
  BidAndPickRuleset as R,
  scoreOf,
  type BidAndPickAction,
  type BidAndPickState,
} from "./rules";

const A = "alice"; // 席 1
const B = "bob"; // 席 2

/** 決まった並びを返す乱数（テスト用。エンジンは Provably Fair の乱数を渡す） */
const fixedRng = (seed = 1): IGameRNG => {
  let x = seed;
  const nextFloat = () => {
    x = (x * 16807) % 2147483647;
    return x / 2147483647;
  };
  return { nextFloat, nextInt: (min, max) => min + Math.floor(nextFloat() * (max - min + 1)) };
};

/** 合法なときだけ適用する（エンジンの dispatch の代わり） */
function step(state: BidAndPickState, action: BidAndPickAction): BidAndPickState {
  expect(R.isValidAction(state, action)).toBe(true);
  return R.reduce(state, action);
}

/** 2 人が着席して開始した状態（開始はヘルパーが受け持つ組み込みの START） */
function start(handSize = 3): BidAndPickState {
  const seated = { ...R.getInitialState({ handSize }, fixedRng()), players: { "1": A, "2": B } };
  const startAction = { type: "START" } as unknown as BidAndPickAction;
  return step(seated, startAction);
}

const bid = (playerId: string, card: number): BidAndPickAction => ({ type: "BID", card, playerId });
const pick = (playerId: string, index: number): BidAndPickAction => ({
  type: "PICK",
  index,
  playerId,
});

describe("BidAndPickRuleset", () => {
  it("開始すると入札フェーズで、賞品が 2 枚めくられ、2 人とも同時に手番になる", () => {
    const s = start();
    expect(s.status).toBe("PLAYING");
    expect(s.flow.phase).toBe("bid");
    expect(s.offer).toHaveLength(2);
    expect(s.deckCount).toBe(4);
    expect(s.activePlayers).toEqual([A, B]);
  });

  it("全員が着席するまで開始できない", () => {
    const waiting = {
      ...R.getInitialState({ handSize: 3 }, fixedRng()),
      players: { "1": A, "2": null },
    };
    expect(R.isValidAction(waiting, { type: "START" } as unknown as BidAndPickAction)).toBe(false);
  });

  it("入札は伏せられ、出した人から手番を外す。2 人そろうと札が開いて勝った人の選択へ", () => {
    let s = start();
    s = step(s, bid(A, 3));
    expect(s.activePlayers).toEqual([B]);
    expect(s.bids["1"]).toMatchObject({ __isSecret: true, value: 3, visibleTo: [A] });
    // 出した人はもう出せない。手札にない札は出せない
    expect(R.isValidAction(s, bid(A, 2))).toBe(false);
    expect(R.isValidAction(s, bid(B, 9))).toBe(false);

    s = step(s, bid(B, 1));
    expect(s.flow.phase).toBe("pick");
    expect(s.lastRound).toMatchObject({ bids: { "1": 3, "2": 1 }, winner: "1" });
    expect(s.hands).toEqual({ "1": [1, 2], "2": [2, 3] });
    // 選べるのは勝った A だけ
    expect(s.activePlayers).toEqual([A]);
    expect(R.getLegalActions(s, B)).toEqual([]);
  });

  it("選んだ賞品は勝った人に、残りは相手に入り、次のラウンドの入札へ", () => {
    let s = step(step(start(), bid(A, 3)), bid(B, 1));
    const [left, right] = s.offer;
    s = step(s, pick(A, 1));
    expect(s.taken).toEqual({ "1": [right], "2": [left] });
    expect(s.flow.phase).toBe("bid");
    expect(s.round).toBe(2);
    expect(s.offer).toHaveLength(2);
    expect(s.activePlayers).toEqual([A, B]);
  });

  it("同じ数字なら賞品を捨て、選択を飛ばして次のラウンドへ", () => {
    let s = start();
    s = step(step(s, bid(A, 2)), bid(B, 2));
    expect(s.lastRound?.winner).toBeNull();
    expect(s.flow.phase).toBe("bid");
    expect(s.round).toBe(2);
    expect(s.taken).toEqual({ "1": [], "2": [] });
  });

  it("手札がなくなったら賞品の合計で勝ち負けが決まる", () => {
    let s = start(3);
    for (const [a, b] of [
      [3, 1],
      [1, 2],
      [2, 3],
    ] as const) {
      s = step(step(s, bid(A, a)), bid(B, b));
      const winner = a > b ? A : B;
      s = step(s, pick(winner, 0));
    }
    const result = R.checkWinCondition(s);
    expect(result.isFinished).toBe(true);
    expect(s.activePlayers).toEqual([]);
    const [a, b] = [scoreOf(s, "1"), scoreOf(s, "2")];
    expect(a + b).toBe(2 * (1 + 2 + 3));
    expect(result.winnerIds).toEqual(a === b ? [] : a > b ? [A] : [B]);
  });

  it("投了は手番でなくてもでき、相手の勝ちになる", () => {
    let s = step(start(), bid(A, 1));
    s = step(s, { type: "RESIGN", playerId: A });
    expect(R.checkWinCondition(s)).toMatchObject({ isFinished: true, winnerIds: [B] });
  });

  it("時間切れの代わりの手: 入札はいちばん小さい札、選択は左の賞品", () => {
    let s = start();
    expect(R.getTimeoutAction!(s, B)).toEqual({ type: "BID", card: 1 });
    s = step(step(s, bid(A, 3)), bid(B, 1));
    expect(R.getTimeoutAction!(s, A)).toEqual({ type: "PICK", index: 0 });
  });

  it("入札のアクションは相手・観戦者に配らない（札の数字が秘密なので）", () => {
    const s = start();
    expect(R.maskAction!(s, bid(A, 3), B)).toBeNull();
    expect(R.maskAction!(s, pick(A, 0), B)).toEqual(pick(A, 0));
  });
});
