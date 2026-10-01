import { expect, test, describe } from "bun:test";
import {
  DaifugoRuleset as RealDaifugoRuleset,
  type DaifugoState,
} from "@engine/ext-daifugo/rules/DaifugoRuleset";
import { createSecret } from "@engine/sdk";
import { assertDeterministic } from "@engine/shared/testing/assertDeterministic";
import { withTestRng } from "@engine/shared/testing/withTestRng";

// ルールセットを直接呼ぶテストなので、固定シードの RNG を補う
const DaifugoRuleset = withTestRng(RealDaifugoRuleset);
const PLAYERS = ["p1", "p2", "p3", "p4"];

/** 指定した手札の PLAYING 状態を組み立てる（配札のシャッフルはテストに不要なので直接差し替える） */
function stateWithHands(
  hands: Record<string, string[]>,
  overrides: Partial<DaifugoState> = {},
): DaifugoState {
  const base = DaifugoRuleset.getInitialState({ playerIds: PLAYERS, ...overrides });
  const secretHands = Object.fromEntries(
    Object.entries(hands).map(([pId, cards]) => [pId, createSecret(cards, [pId])]),
  );
  return {
    ...base,
    ...overrides,
    status: "PLAYING",
    hands: { ...base.hands, ...secretHands },
    activePlayers: ["p1"],
  };
}

describe("DaifugoRuleset ローカルルール（feature flag）", () => {
  test("デフォルト（フラグ無効）では 8 を出しても場は流れず、次の人に手番が移る", () => {
    const state = stateWithHands({
      p1: ["8S", "3S"],
      p2: ["4S"],
      p3: ["4H"],
      p4: ["4D"],
    });

    const next = DaifugoRuleset.reduce(state, { type: "PLAY", playerId: "p1", cards: ["8S"] });

    expect(next.tableCards).toEqual(["8S"]);
    expect(next.activePlayers).toEqual(["p2"]);
  });

  test("eightGiri 有効時: 8 を出すと場が流れ、上がっていなければ同じプレイヤーの手番が続く", () => {
    const state = stateWithHands(
      {
        p1: ["8S", "3S"],
        p2: ["4S"],
        p3: ["4H"],
        p4: ["4D"],
      },
      { eightGiri: true },
    );

    const next = DaifugoRuleset.reduce(state, { type: "PLAY", playerId: "p1", cards: ["8S"] });

    expect(next.tableCards).toEqual([]);
    expect(next.lastPlayedPlayerId).toBeNull();
    expect(next.activePlayers).toEqual(["p1"]);
  });

  test("eightGiri 有効時: 8 を出して上がった場合は次の生存プレイヤーに手番が移る", () => {
    const state = stateWithHands(
      {
        p1: ["8S"],
        p2: ["4S"],
        p3: ["4H"],
        p4: ["4D"],
      },
      { eightGiri: true },
    );

    const next = DaifugoRuleset.reduce(state, { type: "PLAY", playerId: "p1", cards: ["8S"] });

    expect(next.tableCards).toEqual([]);
    expect(next.ranks).toEqual(["p1"]);
    expect(next.activePlayers).toEqual(["p2"]);
  });

  test("kakumei 無効時は 4 枚出しをしても強弱は反転しない", () => {
    const state = stateWithHands({
      p1: ["4S", "4H", "4D", "4C"],
      p2: ["3S"],
      p3: [],
      p4: [],
    });

    const afterQuad = DaifugoRuleset.reduce(state, {
      type: "PLAY",
      playerId: "p1",
      cards: ["4S", "4H", "4D", "4C"],
    });
    expect(afterQuad.revolution).toBe(false);
  });

  test("kakumei 有効時: 4 枚以上の同ランク出しで、以後の場に対する強弱が反転する", () => {
    const state = stateWithHands(
      {
        p1: ["4S", "4H", "4D", "4C"],
        p2: ["3S", "5S"],
        p3: [],
        p4: [],
      },
      { kakumei: true },
    );

    const afterQuad = DaifugoRuleset.reduce(state, {
      type: "PLAY",
      playerId: "p1",
      cards: ["4S", "4H", "4D", "4C"],
    });
    expect(afterQuad.revolution).toBe(true);
    expect(afterQuad.activePlayers).toEqual(["p2"]);

    // 革命中、場に「5」が出ていれば数字の小さい「3」が勝てる
    const tableFive: DaifugoState = { ...afterQuad, tableCards: ["5S"] };
    expect(
      DaifugoRuleset.isValidAction(tableFive, { type: "PLAY", playerId: "p2", cards: ["3S"] }),
    ).toBe(true);

    // 革命が無ければ同じ場面で「3」は「5」に勝てない（比較用）
    const tableFiveNoRevolution: DaifugoState = { ...tableFive, revolution: false };
    expect(
      DaifugoRuleset.isValidAction(tableFiveNoRevolution, {
        type: "PLAY",
        playerId: "p2",
        cards: ["3S"],
      }),
    ).toBe(false);
  });

  test("kakumei 有効時: もう一度 4 枚以上の同ランク出しをすると強弱が元に戻る", () => {
    let state = stateWithHands(
      {
        p1: ["4S", "4H", "4D", "4C"],
        p2: ["5S", "5H", "5D", "5C"],
        p3: [],
        p4: [],
      },
      { kakumei: true },
    );

    state = DaifugoRuleset.reduce(state, {
      type: "PLAY",
      playerId: "p1",
      cards: ["4S", "4H", "4D", "4C"],
    });
    expect(state.revolution).toBe(true);

    state = DaifugoRuleset.reduce(state, {
      type: "PLAY",
      playerId: "p2",
      cards: ["5S", "5H", "5D", "5C"],
    });
    expect(state.revolution).toBe(false);
  });

  test("フラグを有効にしても決定論的である（assertDeterministic）", () => {
    assertDeterministic({
      rules: RealDaifugoRuleset,
      options: {
        clientSeed: "daifugo-seed-A",
        serverSeed: "daifugo-server-A",
        players: PLAYERS,
        playerIds: PLAYERS,
        kakumei: true,
        eightGiri: true,
      },
      playerIds: PLAYERS,
      maxSteps: 60,
    });
  });
});

describe("DaifugoRuleset 手札の照合（マルチセット）", () => {
  test("手札に 1 枚しかないカードを重複指定しても出せない（同ランクの水増しで革命を起こせない）", () => {
    const state = stateWithHands({
      p1: ["5H", "3S", "3D"],
      p2: [],
      p3: [],
      p4: [],
    });

    // 手札は 5H を 1 枚しか持っていないのに、3 枚あるかのように指定
    expect(
      DaifugoRuleset.isValidAction(state, {
        type: "PLAY",
        playerId: "p1",
        cards: ["5H", "5H", "5H"],
      }),
    ).toBe(false);
  });

  test("場のスリーカードに、手札 1 枚の水増しトリプルで勝てない", () => {
    const state = stateWithHands(
      {
        p1: ["5H", "3S", "3D"],
        p2: [],
        p3: [],
        p4: [],
      },
      { tableCards: ["4S", "4H", "4D"] },
    );

    expect(
      DaifugoRuleset.isValidAction(state, {
        type: "PLAY",
        playerId: "p1",
        cards: ["5H", "5H", "5H"],
      }),
    ).toBe(false);
  });

  test("kakumei 有効時、手札 1 枚の水増し 4 枚出しでは革命を起こせない", () => {
    const state = stateWithHands(
      {
        p1: ["5H", "3S", "3D", "3C"],
        p2: [],
        p3: [],
        p4: [],
      },
      { kakumei: true },
    );

    expect(
      DaifugoRuleset.isValidAction(state, {
        type: "PLAY",
        playerId: "p1",
        cards: ["5H", "5H", "5H", "5H"],
      }),
    ).toBe(false);
  });

  test("直接 reduce を呼んでも、水増し分は手札から余分に削られない（防御的なフォールバック）", () => {
    const state = stateWithHands({
      p1: ["5H", "3S", "3D"],
      p2: [],
      p3: [],
      p4: [],
    });

    // isValidAction をバイパスして reduce を直接呼んでも、存在しない枚数ぶんの削除は起きない
    const next = DaifugoRuleset.reduce(state, {
      type: "PLAY",
      playerId: "p1",
      cards: ["5H", "5H", "5H"],
    });
    expect(next.hands.p1.value).toEqual(["5H", "3S", "3D"]);
  });

  test("ジョーカーは 2 枚とも持っていれば正当に 2 枚出しできる（マルチセット照合の健全性）", () => {
    const state = stateWithHands({
      p1: ["JR", "JR", "3S"],
      p2: [],
      p3: [],
      p4: [],
    });

    expect(
      DaifugoRuleset.isValidAction(state, { type: "PLAY", playerId: "p1", cards: ["JR", "JR"] }),
    ).toBe(true);

    const next = DaifugoRuleset.reduce(state, {
      type: "PLAY",
      playerId: "p1",
      cards: ["JR", "JR"],
    });
    expect(next.hands.p1.value).toEqual(["3S"]);
  });
});

describe("DaifugoRuleset: 拒否の理由（explainInvalidAction）", () => {
  const explain = RealDaifugoRuleset.explainInvalidAction!;
  const play = (cards: string[]) => ({ type: "PLAY" as const, playerId: "p1", cards });

  test("持っていない・数字がばらばら・枚数ちがい・弱い", () => {
    const state = { ...stateWithHands({ p1: ["5S", "5H", "7S", "3D"] }), tableCards: ["6D"] };
    expect(explain(state, play(["KS"]))).toEqual({ code: "NOT_IN_HAND" });
    expect(explain(state, play(["5S", "7S"]))).toEqual({ code: "MIXED_RANKS" });
    expect(explain(state, play(["5S", "5H"]))).toEqual({
      code: "WRONG_COUNT",
      params: { count: 1 },
    });
    expect(explain(state, play(["3D"]))).toEqual({ code: "TOO_WEAK" });
    expect(explain(state, play(["7S"]))).toBeUndefined();
  });

  test("革命中は弱い（数字の小さい）カードを出す", () => {
    const state = {
      ...stateWithHands({ p1: ["7S", "3D"] }),
      tableCards: ["6D"],
      revolution: true,
    };
    expect(explain(state, play(["7S"]))).toEqual({ code: "TOO_STRONG" });
    expect(explain(state, play(["3D"]))).toBeUndefined();
  });
});
