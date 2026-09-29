// extensions/texas-holdem/rules/TexasHoldemMatchRuleset.test.ts
import { describe, it, expect } from "bun:test";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { createSecret, type Masked } from "@engine/sdk";
import {
  TexasHoldemMatchRuleset,
  type TexasHoldemMatchAction,
  type TexasHoldemMatchOptions,
  type TexasHoldemMatchState,
} from "@engine/ext-texas-holdem/rules/TexasHoldemMatchRuleset";

type Engine = UniversalEngine<TexasHoldemMatchState, TexasHoldemMatchAction>;
const S = (e: Engine) => e.getState();

/** JOIN → START 済みのエンジン。最初のハンドのボタンは players[0] */
function started(
  players: string[],
  options: TexasHoldemMatchOptions = {},
  seed = "tournament",
): Engine {
  const engine: Engine = new UniversalEngine<TexasHoldemMatchState, TexasHoldemMatchAction>(
    TexasHoldemMatchRuleset,
    {
      clientSeed: seed,
      serverSeed: seed,
      ...options,
    },
  );
  for (const id of players) expect(engine.dispatch({ type: "JOIN", playerId: id })).toBe(true);
  expect(engine.dispatch({ type: "START", playerId: players[0] })).toBe(true);
  return engine;
}

const must = (e: Engine, action: TexasHoldemMatchAction) =>
  expect(e.dispatch(action), `${action.playerId} ${action.type}`).toBe(true);

/** 手番の人をフォールドさせる（ヘッズアップならそれでハンドが終わる） */
const foldCurrent = (e: Engine) => must(e, { type: "FOLD", playerId: S(e).activePlayers![0]! });

/** 試合全体のチップ（持ち越し分 + 進行中のハンドのポット）は常に一定 */
const totalChips = (s: TexasHoldemMatchState) =>
  s.status === "PLAYING"
    ? Object.values(s.hand.playerChips).reduce((a, b) => a + b, 0) + s.hand.pot
    : Object.values(s.chips).reduce((a, b) => a + b, 0);

describe("TexasHoldemMatchRuleset", () => {
  it("2 人着席するまで開始できず、開始すると全員に同じチップを配って最初のハンドを配る", () => {
    const engine: Engine = new UniversalEngine<TexasHoldemMatchState, TexasHoldemMatchAction>(
      TexasHoldemMatchRuleset,
      {
        initialChips: 500,
        bigBlind: 50,
      },
    );
    engine.dispatch({ type: "JOIN", playerId: "a" });
    expect(TexasHoldemMatchRuleset.isValidAction(S(engine), { type: "START", playerId: "a" })).toBe(
      false,
    );
    engine.dispatch({ type: "JOIN", playerId: "b" });
    must(engine, { type: "START", playerId: "a" });

    const s = S(engine);
    expect(s.status).toBe("PLAYING");
    expect(s.handNumber).toBe(1);
    expect(s.chips).toEqual({ a: 500, b: 500 });
    expect([s.smallBlind, s.bigBlind]).toEqual([25, 50]);
    expect(s.hand.phase).toBe("PRE_FLOP");
    expect(s.hand.pot).toBe(75);
    // ヘッズアップはボタン = SB が先に行動する
    expect(s.activePlayers).toEqual(["a"]);
    // 開始後の飛び入りは受け付けない
    expect(engine.dispatch({ type: "JOIN", playerId: "c" })).toBe(false);
  });

  it("ハンドが終わるとチップを持ち越し、ボタンを回して次のハンドを配る", () => {
    const engine = started(["a", "b", "c"]);
    const first = S(engine);
    expect(first.hand.playerIds[first.hand.dealerIndex]).toBe("a");

    // 3 人: ボタン a → SB b → BB c。a と b が降りれば c がブラインドを取る
    must(engine, { type: "FOLD", playerId: "a" });
    must(engine, { type: "FOLD", playerId: "b" });

    const s = S(engine);
    expect(s.handNumber).toBe(2);
    expect(s.chips).toEqual({ a: 1000, b: 990, c: 1010 });
    expect(s.lastHand?.handNumber).toBe(1);
    expect(s.lastHand?.result.reason).toBe("FOLD");
    expect(s.lastHand?.result.winnerIds).toEqual(["c"]);
    expect(s.ranking).toEqual(["c", "a", "b"]);
    // 持ち越したチップで次のハンドが始まり、ボタンは b へ
    expect(s.hand.playerIds[s.hand.dealerIndex]).toBe("b");
    expect(totalChips(s)).toBe(3000);
    // ボタン b → SB c → BB a のブラインドを持ち越したチップから払っている
    expect(s.hand.playerChips).toEqual({ a: 980, b: 990, c: 1000 });
  });

  it("blindIncreaseEvery ハンドごとにブラインドが 2 倍になる", () => {
    const engine = started(["a", "b"], { bigBlind: 20, blindIncreaseEvery: 2 });
    const blinds: number[] = [];
    for (let i = 0; i < 5; i++) {
      blinds.push(S(engine).bigBlind);
      foldCurrent(engine);
    }
    expect(blinds).toEqual([20, 20, 40, 40, 80]);
  });

  it("maxHands に達するとチップの多い人の勝ちで終わる", () => {
    const engine = started(["a", "b"], { maxHands: 1 });
    // ヘッズアップ: ボタン a（SB）が降りて b が勝つ
    must(engine, { type: "FOLD", playerId: "a" });
    const s = S(engine);
    expect(s.status).toBe("FINISHED");
    expect(s.winnerIds).toEqual(["b"]);
    expect(s.ranking).toEqual(["b", "a"]);
    expect(TexasHoldemMatchRuleset.getLegalActions(s, "a")).toEqual([]);
  });

  it("チップが尽きた人は脱落し、最後の 1 人が勝つ", () => {
    const engine = started(["a", "b"]);
    // a の持ちチップを 30 にし、ショーダウンで負ける手札と場札に差し替える（a: K のワンペア、b: ツーペア）
    const s = structuredClone(S(engine));
    s.chips = { a: 30, b: 1970 };
    s.hand.playerChips = { a: 20, b: 1950 }; // ブラインド（a: 10、b: 20）を払った後
    s.hand.hands.a = createSecret(["2C", "7D"], ["a"], ["?", "?"]);
    s.hand.hands.b = createSecret(["AS", "AH"], ["b"], ["?", "?"]);
    s.hand.deck = createSecret(["3S", "4H", "9C", "KD", "KS"], [], ["?", "?", "?", "?", "?"]);
    engine.loadState(s, engine.getReplayData());

    must(engine, { type: "RAISE", playerId: "a", amount: 10 }); // オールイン
    must(engine, { type: "CALL", playerId: "b" });

    const end = S(engine);
    expect(end.status).toBe("FINISHED");
    expect(end.eliminated).toEqual(["a"]);
    expect(end.winnerIds).toEqual(["b"]);
    expect(end.chips).toEqual({ a: 0, b: 2000 });
    expect(end.lastHand?.result.reason).toBe("SHOWDOWN");
    expect(end.lastHand?.eliminated).toEqual(["a"]);
    // ショーダウンの手札は結果に残る
    expect(end.lastHand?.revealedHands).toEqual({ a: ["2C", "7D"], b: ["AS", "AH"] });
  });

  it("脱落した人は次のハンドに配られず、ボタンは生存者の間で回る", () => {
    const engine = started(["a", "b", "c"]);
    // c（BB）を脱落させる: c のチップを 20 にして、BB の全額を a の手に負けさせる
    const s = structuredClone(S(engine));
    s.chips = { a: 1000, b: 1000, c: 20 };
    s.hand.playerChips = { a: 1000, b: 990, c: 0 };
    s.hand.allInPlayers = ["c"];
    s.hand.hands.a = createSecret(["AS", "AH"], ["a"], ["?", "?"]);
    s.hand.hands.c = createSecret(["2C", "7D"], ["c"], ["?", "?"]);
    s.hand.deck = createSecret(["3S", "4H", "9C", "KD", "QS"], [], ["?", "?", "?", "?", "?"]);
    engine.loadState(s, engine.getReplayData());

    must(engine, { type: "CALL", playerId: "a" });
    must(engine, { type: "FOLD", playerId: "b" });

    const next = S(engine);
    expect(next.status).toBe("PLAYING");
    expect(next.eliminated).toEqual(["c"]);
    expect(next.handNumber).toBe(2);
    expect(next.hand.playerIds).toEqual(["a", "b"]);
    expect(next.hand.playerIds[next.hand.dealerIndex]).toBe("b");
    expect(next.ranking.at(-1)).toBe("c");
    expect(totalChips(next)).toBe(2020);
    // 脱落した人には手番も合法手も無い
    expect(TexasHoldemMatchRuleset.getLegalActions(next, "c")).toEqual([]);
  });

  it("他人の手札と山札はマスクされる（ハンドは入れ子でもマスクが効く）", () => {
    const engine = started(["a", "b"]);
    const view = engine.getMaskedState("a") as unknown as Masked<TexasHoldemMatchState>;
    expect(view.hand.hands.a).toHaveLength(2);
    expect(view.hand.hands.a).not.toContain("?");
    expect(view.hand.hands.b).toEqual(["?", "?"]);
    expect(view.hand.deck).toEqual(Array(48).fill("?"));
  });

  it("合法手をランダムに選び続けても、チップの総額を保ったまま最後は 1 人が勝つ", () => {
    const players = ["a", "b", "c", "d"];
    const engine = started(players, { initialChips: 200, bigBlind: 20, blindIncreaseEvery: 3 });
    const rng = new MersenneTwisterRNG(7);
    for (let step = 0; step < 5000 && S(engine).status === "PLAYING"; step++) {
      const s = S(engine);
      const actor = s.activePlayers![0]!;
      const legal = TexasHoldemMatchRuleset.getLegalActions(s, actor);
      expect(legal.length).toBeGreaterThan(0);
      must(engine, legal[rng.nextInt(0, legal.length - 1)]!);
      expect(totalChips(S(engine))).toBe(800);
    }
    const end = S(engine);
    expect(end.status).toBe("FINISHED");
    expect(end.winnerIds).toHaveLength(1);
    expect(end.eliminated).toHaveLength(3);
    expect(end.chips[end.winnerIds![0]!]).toBe(800);
    expect(end.ranking[0]).toBe(end.winnerIds![0]!);
  });
});
