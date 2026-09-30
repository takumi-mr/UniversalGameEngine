import { describe, expect, test } from "bun:test";
import { createSecret, type Secret } from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { withTestRng } from "@engine/shared/testing/withTestRng";
import {
  JijinukiRuleset,
  JOKER,
  OldMaidRuleset as RealOldMaidRuleset,
  rankOf,
  type Card,
  type OldMaidState,
} from "@engine/ext-old-maid/rules/OldMaidRuleset";

// ルールセットを直接呼ぶテストなので、固定シードの RNG を補う
const OldMaidRuleset = withTestRng(RealOldMaidRuleset);
const PLAYERS = ["p1", "p2", "p3"];

function allCards(state: OldMaidState): Card[] {
  return [...Object.values(state.hands).flatMap((h) => h.value), ...state.discards];
}

/** 指定した手札で p1 の手番の PLAYING 状態を作る */
function stateWithHands(hands: Record<string, Card[]>): OldMaidState {
  const ids = Object.keys(hands);
  const base = OldMaidRuleset.getInitialState({ playerIds: ids });
  return {
    ...base,
    hands: Object.fromEntries(ids.map((id) => [id, createSecret(hands[id]!, [id])])),
    discards: [],
    finished: [],
    activePlayers: [ids[0]!],
  };
}

describe("OldMaidRuleset 配札", () => {
  test("ババ抜きは 53 枚を配り切り、手札に同じ数字の 2 枚組が残らない", () => {
    const state = OldMaidRuleset.getInitialState({ playerIds: PLAYERS });
    expect(state.status).toBe("PLAYING");
    expect(state.variant).toBe("babanuki");
    expect(allCards(state)).toHaveLength(53);
    expect(state.discards.length % 2).toBe(0);
    for (const id of PLAYERS) {
      const ranks = state.hands[id]!.value.map(rankOf);
      expect(new Set(ranks).size).toBe(ranks.length);
      expect(state.hands[id]!.visibleTo).toEqual([id]);
    }
    expect(Object.values(state.hands).filter((h) => h.value.includes(JOKER))).toHaveLength(1);
    expect(state.jiji.value).toBeNull();
  });

  test("ジジ抜きはジョーカー無しの 52 枚から 1 枚を誰にも見えないように抜く", () => {
    const state = OldMaidRuleset.getInitialState({ playerIds: PLAYERS, jiji: true });
    expect(state.variant).toBe("jijinuki");
    const jiji = state.jiji.value!;
    expect(jiji).not.toBe(JOKER);
    expect(state.jiji.visibleTo).toEqual([]);
    const cards = allCards(state);
    expect(cards).toHaveLength(51);
    expect(cards).not.toContain(jiji);
    expect(cards).not.toContain(JOKER);
  });

  test("ロビーのジジ抜きは作成オプションに関わらずジジ抜きで始まる", () => {
    const state = withTestRng(JijinukiRuleset).getInitialState({ playerIds: PLAYERS, jiji: false });
    expect(state.variant).toBe("jijinuki");
  });

  test("playerIds なしで作ると席を用意して待ち、2 人以上座ってから START で配る", () => {
    const waiting = OldMaidRuleset.getInitialState({});
    expect(waiting.status).toBe("WAITING");
    expect(Object.keys(waiting.players ?? {})).toHaveLength(4);
    expect(OldMaidRuleset.isValidAction(waiting, { type: "START", playerId: "a" })).toBe(false);

    const seated = { ...waiting, players: { ...waiting.players, "1": "a", "2": "b" } };
    expect(OldMaidRuleset.isValidAction(seated, { type: "START", playerId: "a" })).toBe(true);
    const started = OldMaidRuleset.reduce(seated, { type: "START", playerId: "a" });
    expect(started.status).toBe("PLAYING");
    expect(started.playerIds).toEqual(["a", "b"]);
    expect(allCards(started)).toHaveLength(53);
  });
});

describe("OldMaidRuleset 引く", () => {
  test("次の人の手札から位置を指定して引き、2 枚組になれば捨てる", () => {
    const state = stateWithHands({ p1: ["AS", "3H"], p2: ["AH", "5D"], p3: ["JR", "9C"] });
    expect(OldMaidRuleset.getLegalActions(state, "p1")).toEqual([
      { type: "DRAW", index: 0, playerId: "p1" },
      { type: "DRAW", index: 1, playerId: "p1" },
    ]);
    expect(OldMaidRuleset.getLegalActions(state, "p2")).toEqual([]);

    const next = OldMaidRuleset.reduce(state, { type: "DRAW", index: 0, playerId: "p1" });
    expect(next.hands.p1!.value).toEqual(["3H"]);
    expect(next.hands.p2!.value).toEqual(["5D"]);
    expect(next.discards).toEqual(["AS", "AH"]);
    expect(next.lastDraw).toEqual({ drawerId: "p1", fromId: "p2", index: 0, pair: ["AS", "AH"] });
    // 引かれた人が次の手番
    expect(next.activePlayers).toEqual(["p2"]);
  });

  test("そろわなければ引いたカードを手札に加える", () => {
    const state = stateWithHands({ p1: ["AS", "3H"], p2: ["AH", "5D"], p3: ["JR", "9C"] });
    const next = OldMaidRuleset.reduce(state, { type: "DRAW", index: 1, playerId: "p1" });
    expect([...next.hands.p1!.value].sort()).toEqual(["3H", "5D", "AS"]);
    expect(next.lastDraw?.pair).toBeNull();
    expect(next.discards).toEqual([]);
  });

  test("範囲外の位置・手番でない人・上がった人を飛ばした相手を正しく扱う", () => {
    const state = stateWithHands({ p1: ["AS", "3H"], p2: [], p3: ["JR", "3C"] });
    expect(OldMaidRuleset.isValidAction(state, { type: "DRAW", index: 2, playerId: "p1" })).toBe(
      false,
    );
    expect(OldMaidRuleset.isValidAction(state, { type: "DRAW", index: 0, playerId: "p3" })).toBe(
      false,
    );
    // p2 は手札が無いので p3 から引く
    const next = OldMaidRuleset.reduce(state, { type: "DRAW", index: 1, playerId: "p1" });
    expect(next.lastDraw?.fromId).toBe("p3");
    expect(next.discards).toEqual(["3H", "3C"]);
    expect(next.activePlayers).toEqual(["p3"]);
  });

  test("引かれて手札が無くなった人は上がり、手番はその次の人へ", () => {
    const state = stateWithHands({ p1: ["AS", "JR"], p2: ["AH"], p3: ["5C", "7D"] });
    const next = OldMaidRuleset.reduce(state, { type: "DRAW", index: 0, playerId: "p1" });
    expect(next.finished).toEqual(["p2"]);
    expect(next.activePlayers).toEqual(["p3"]);
  });

  test("最後の 1 人が残ったら終局し、その人が負け。残りの手札と抜いたカードを公開する", () => {
    const engine = new UniversalEngine(RealOldMaidRuleset, {
      serverSeed: "s",
      playerIds: ["p1", "p2"],
    });
    const state = engine.getState();
    engine.loadState({
      ...state,
      hands: { p1: createSecret(["AS"], ["p1"]), p2: createSecret(["AH", "JR"], ["p2"]) },
      finished: [],
      activePlayers: ["p1"],
    } as OldMaidState);
    engine.dispatch({ type: "DRAW", index: 0, playerId: "p1" });

    const end = engine.getState();
    expect(end.status).toBe("FINISHED");
    expect(end.loserId).toBe("p2");
    expect(end.finished).toEqual(["p1"]);
    const masked = engine.getMaskedState("p1") as unknown as { hands: Record<string, Card[]> };
    expect(masked.hands.p2).toEqual(["JR"]);
  });
});

describe("OldMaidRuleset 秘匿", () => {
  test("他人の手札は枚数ぶんの ? になり、ジジは終局まで誰にも見えない", () => {
    const engine = new UniversalEngine(RealOldMaidRuleset, {
      serverSeed: "seed",
      playerIds: PLAYERS,
      jiji: true,
    });
    const state = engine.getState();
    const masked = engine.getMaskedState("p1") as unknown as {
      hands: Record<string, Card[]>;
      jiji: unknown;
    };
    expect(masked.hands.p1).toEqual(state.hands.p1!.value);
    expect(masked.hands.p2).toEqual(state.hands.p2!.value.map(() => "?"));
    expect(masked.jiji).toBe("?");
    expect(state.revealedJiji).toBeNull();
  });

  test("マスク後の状態（手札が配列）でも合法手を求められる", () => {
    const state = stateWithHands({ p1: ["AS"], p2: ["AH", "5D", "7C"], p3: ["JR"] });
    const masked = {
      ...state,
      hands: { ...state.hands, p2: ["?", "?", "?"] as unknown as Secret<Card[]> },
    };
    expect(OldMaidRuleset.getLegalActions(masked, "p1")).toHaveLength(3);
  });
});

describe("OldMaidRuleset 通し対局", () => {
  for (const jiji of [false, true]) {
    for (const count of [2, 3, 4]) {
      test(`${jiji ? "ジジ抜き" : "ババ抜き"} ${count} 人で必ず終わり、負けは 1 人`, () => {
        const ids = Array.from({ length: count }, (_, i) => `p${i + 1}`);
        const engine = new UniversalEngine(RealOldMaidRuleset, {
          serverSeed: `seed-${count}`,
          playerIds: ids,
          jiji,
        });
        for (let step = 0; step < 5000 && engine.getState().status === "PLAYING"; step++) {
          const pid = engine.getState().activePlayers![0]!;
          const legal = engine.getLegalActions(pid);
          engine.dispatch(legal[step % legal.length]!);
        }
        const end = engine.getState();
        expect(end.status).toBe("FINISHED");
        expect(end.loserId).not.toBeNull();
        expect([...end.finished, end.loserId].sort()).toEqual([...ids].sort());
        const last = end.hands[end.loserId!]!.value;
        expect(last).toHaveLength(1);
        if (jiji) expect(rankOf(last[0]!)).toBe(rankOf(end.revealedJiji!));
        else expect(last).toEqual([JOKER]);
      });
    }
  }
});
