import { expect, test, describe } from "bun:test";
import {
  WerewolfRuleset as RealWerewolfRuleset,
  getTeam,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";
import { withTestRng } from "@engine/shared/testing/withTestRng";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

// ルールセットを直接呼ぶテストなので、固定シードの RNG を補う
const WerewolfRuleset = withTestRng(RealWerewolfRuleset);
import type {
  WerewolfAction,
  WerewolfRole,
  WerewolfState,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";

// テスト用ヘルパー: 特定の役職配分で状態を作成
function createTestState(roleAssignment: Record<string, WerewolfRole>): WerewolfState {
  const playerIds = Object.keys(roleAssignment);
  const state = WerewolfRuleset.getInitialState({ playerIds });
  state.status = "PLAYING";

  // 役職を上書き
  for (const [pId, role] of Object.entries(roleAssignment)) {
    state.roles[pId] = {
      __isSecret: true,
      value: role,
      visibleTo: [pId],
    };
  }

  // 人狼同士の可視性を設定
  const withRole = (role: WerewolfRole) => playerIds.filter((id) => roleAssignment[id] === role);
  const werewolfIds = withRole("werewolf");
  for (const wId of werewolfIds) {
    state.roles[wId].visibleTo = [...werewolfIds];
  }

  // 役職ごとの Secret の公開先を、上書きした役職に合わせる
  state.wolfVotes.visibleTo = werewolfIds;
  state.seerResults.visibleTo = withRole("seer");
  state.mediumResults.visibleTo = withRole("medium");
  state.lastGuardTarget.visibleTo = withRole("guard");

  // 夜は生存者全員が手番
  state.activePlayers = [...playerIds];
  return state;
}

function act(state: WerewolfState, action: WerewolfAction): WerewolfState {
  expect(WerewolfRuleset.isValidAction(state, action)).toBe(true);
  return WerewolfRuleset.reduce(state, action);
}

// 夜に actors 以外の生存者（村人・霊媒師など）の PASS をまとめて出す
function passOthers(state: WerewolfState, ...actors: string[]): WerewolfState {
  let next = state;
  for (const pId of state.alivePlayers) {
    if (actors.includes(pId)) continue;
    next = act(next, { type: "PASS", playerId: pId });
  }
  return next;
}

// 昼の議論を全員スキップして投票フェーズへ
function skipDiscussion(state: WerewolfState): WerewolfState {
  let next = state;
  for (const pId of [...state.alivePlayers]) {
    next = act(next, { type: "SKIP_DISCUSSION", playerId: pId });
  }
  return next;
}

const FIVE: Record<string, WerewolfRole> = {
  p1: "werewolf",
  p2: "villager",
  p3: "villager",
  p4: "seer",
  p5: "villager",
};

describe("WerewolfRuleset", () => {
  const playerIds = ["p1", "p2", "p3", "p4", "p5"];

  describe("getInitialState", () => {
    test("should create initial state with correct player count", () => {
      const state = WerewolfRuleset.getInitialState({ playerIds });
      expect(state.playerIds).toEqual(playerIds);
      expect(state.alivePlayers).toEqual(playerIds);
      expect(state.deadPlayers).toHaveLength(0);
      expect(state.phase).toBe("NIGHT_ACTION");
      expect(state.day).toBe(1);
    });

    test("should assign roles to all players", () => {
      const state = WerewolfRuleset.getInitialState({ playerIds });
      for (const pId of playerIds) {
        expect(state.roles[pId]).toBeDefined();
        expect(state.roles[pId].__isSecret).toBe(true);
      }
    });

    test("should have correct role distribution for 5 players", () => {
      const state = WerewolfRuleset.getInitialState({ playerIds });
      const roles = playerIds.map((id) => state.roles[id].value);
      // 5人: 人狼1, 占い師1, 残り3人は村人
      expect(roles.filter((r) => r === "werewolf").length).toBe(1);
      expect(roles.filter((r) => r === "seer").length).toBe(1);
    });

    test("should have correct role distribution for 8 players", () => {
      const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
      const state = WerewolfRuleset.getInitialState({ playerIds: ids });
      const roles = ids.map((id) => state.roles[id].value);
      // 8人: 人狼2
      expect(roles.filter((r) => r === "werewolf").length).toBe(2);
    });

    test("席の数は seats で決まる（既定 8、範囲外は既定）", () => {
      expect(Object.keys(WerewolfRuleset.getInitialState({}).players!)).toHaveLength(8);
      expect(Object.keys(WerewolfRuleset.getInitialState({ seats: 15 }).players!)).toHaveLength(15);
      expect(Object.keys(WerewolfRuleset.getInitialState({ seats: 99 }).players!)).toHaveLength(8);
    });

    test("夜は生存者全員が手番（手番から役職が割れない）", () => {
      const state = WerewolfRuleset.getInitialState({ playerIds });
      expect(state.activePlayers).toEqual(playerIds);
    });
  });

  describe("getTeam", () => {
    test("should return correct team for each role", () => {
      expect(getTeam("villager")).toBe("village");
      expect(getTeam("seer")).toBe("village");
      expect(getTeam("guard")).toBe("village");
      expect(getTeam("medium")).toBe("village");
      expect(getTeam("werewolf")).toBe("werewolf");
    });
  });

  describe("isValidAction", () => {
    test("werewolf cannot attack another werewolf", () => {
      const state = createTestState({ ...FIVE, p2: "werewolf" });
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p2",
          playerId: "p1",
        }),
      ).toBe(false);
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p3",
          playerId: "p1",
        }),
      ).toBe(true);
    });

    test("seer cannot divine themselves", () => {
      const state = createTestState(FIVE);
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p4",
          playerId: "p4",
        }),
      ).toBe(false);
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p1",
          playerId: "p4",
        }),
      ).toBe(true);
    });

    test("guard cannot protect themselves", () => {
      const state = createTestState({ ...FIVE, p5: "guard" });
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p5",
          playerId: "p5",
        }),
      ).toBe(false);
    });

    test("guard cannot protect same target consecutively", () => {
      const state = createTestState({ ...FIVE, p5: "guard" });
      state.lastGuardTarget.value = "p2";
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p2",
          playerId: "p5",
        }),
      ).toBe(false);
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p3",
          playerId: "p5",
        }),
      ).toBe(true);
    });

    test("dead players cannot act", () => {
      const state = createTestState(FIVE);
      state.alivePlayers = ["p1", "p3", "p4", "p5"]; // p2 is dead
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p3",
          playerId: "p2",
        }),
      ).toBe(false);
      expect(WerewolfRuleset.isValidAction(state, { type: "PASS", playerId: "p2" })).toBe(false);
    });

    test("villager cannot choose a night target (only PASS)", () => {
      const state = createTestState(FIVE);
      expect(
        WerewolfRuleset.isValidAction(state, {
          type: "NIGHT_ACTION",
          target: "p1",
          playerId: "p2",
        }),
      ).toBe(false);
      expect(WerewolfRuleset.isValidAction(state, { type: "PASS", playerId: "p2" })).toBe(true);
    });

    test("一度行動したら同じ夜にもう一度は行動できない", () => {
      const state = act(createTestState(FIVE), { type: "PASS", playerId: "p2" });
      expect(WerewolfRuleset.isValidAction(state, { type: "PASS", playerId: "p2" })).toBe(false);
    });

    test("vote is only valid during DAY_VOTE phase", () => {
      const state = createTestState(FIVE);
      state.phase = "DAY_VOTE";
      state.activePlayers = state.alivePlayers;
      expect(
        WerewolfRuleset.isValidAction(state, { type: "VOTE", target: "p1", playerId: "p2" }),
      ).toBe(true);

      // NIGHT_ACTION phase で VOTE は不正
      state.phase = "NIGHT_ACTION";
      expect(
        WerewolfRuleset.isValidAction(state, { type: "VOTE", target: "p1", playerId: "p2" }),
      ).toBe(false);
    });
  });

  describe("reduce - night phase", () => {
    test("全員が行動し終えるまで夜は明けない", () => {
      let next = act(createTestState(FIVE), {
        type: "NIGHT_ACTION",
        target: "p2",
        playerId: "p1",
      });
      next = act(next, { type: "NIGHT_ACTION", target: "p1", playerId: "p4" });
      expect(next.phase).toBe("NIGHT_ACTION");
      expect(next.activePlayers?.sort()).toEqual(["p2", "p3", "p5"]);
    });

    test("should resolve night attack and transition to day", () => {
      let next = act(createTestState(FIVE), {
        type: "NIGHT_ACTION",
        target: "p2",
        playerId: "p1",
      });
      next = act(next, { type: "NIGHT_ACTION", target: "p1", playerId: "p4" });
      next = passOthers(next, "p1", "p4");

      // 夜が解決され、昼の議論フェーズへ
      expect(next.phase).toBe("DAY_DISCUSSION");
      expect(next.alivePlayers).not.toContain("p2");
      expect(next.deadPlayers).toHaveLength(1);
      expect(next.deadPlayers[0].playerId).toBe("p2");
      expect(next.deadPlayers[0].cause).toBe("attacked");
      expect(next.lastNightResult).toEqual({ attackedPlayerId: "p2" });
    });

    test("guard should protect from werewolf attack", () => {
      let next = act(createTestState({ ...FIVE, p5: "guard" }), {
        type: "NIGHT_ACTION",
        target: "p2",
        playerId: "p1",
      });
      next = act(next, { type: "NIGHT_ACTION", target: "p1", playerId: "p4" });
      next = act(next, { type: "NIGHT_ACTION", target: "p2", playerId: "p5" });
      next = passOthers(next, "p1", "p4", "p5");

      // 護衛成功でp2は生存（護衛が成功したかは公開しない）
      expect(next.phase).toBe("DAY_DISCUSSION");
      expect(next.alivePlayers).toContain("p2");
      expect(next.deadPlayers).toHaveLength(0);
      expect(next.lastNightResult).toEqual({ attackedPlayerId: null });
      expect(next.lastGuardTarget.value).toBe("p2");
    });

    test("seer should receive divination result", () => {
      let next = act(createTestState(FIVE), {
        type: "NIGHT_ACTION",
        target: "p2",
        playerId: "p1",
      });
      next = act(next, { type: "NIGHT_ACTION", target: "p1", playerId: "p4" });
      next = passOthers(next, "p1", "p4");

      // 占い結果が記録されている（占い師本人だけが見える）
      expect(next.seerResults.visibleTo).toEqual(["p4"]);
      expect(next.seerResults.value).toEqual([{ day: 1, target: "p1", team: "werewolf" }]);
    });

    test("人狼の襲撃先は希望の多数決。人狼同士は希望を見られる", () => {
      const roles: Record<string, WerewolfRole> = {
        w1: "werewolf",
        w2: "werewolf",
        w3: "werewolf",
        a: "villager",
        b: "villager",
        c: "villager",
        d: "villager",
        e: "seer",
      };
      let next = act(createTestState(roles), { type: "NIGHT_ACTION", target: "a", playerId: "w1" });
      expect(next.wolfVotes.visibleTo.sort()).toEqual(["w1", "w2", "w3"]);
      expect(next.wolfVotes.value).toEqual({ w1: "a" });
      next = act(next, { type: "NIGHT_ACTION", target: "b", playerId: "w2" });
      next = act(next, { type: "NIGHT_ACTION", target: "b", playerId: "w3" });
      next = act(next, { type: "NIGHT_ACTION", target: "w1", playerId: "e" });
      next = passOthers(next, "w1", "w2", "w3", "e");
      expect(next.lastNightResult).toEqual({ attackedPlayerId: "b" });
    });

    test("人狼が全員 PASS なら襲撃は起きない", () => {
      let next = act(createTestState(FIVE), { type: "PASS", playerId: "p1" });
      next = passOthers(next, "p1");
      expect(next.phase).toBe("DAY_DISCUSSION");
      expect(next.deadPlayers).toHaveLength(0);
    });

    test("騎士が PASS すると連続護衛の制限が解ける", () => {
      const state = createTestState({ ...FIVE, p5: "guard" });
      state.lastGuardTarget.value = "p2";
      const next = passOthers(state);
      expect(next.lastGuardTarget.value).toBeNull();
    });

    test("霊媒師は前日に処刑された人の陣営を夜に知る", () => {
      const roles: Record<string, WerewolfRole> = {
        w1: "werewolf",
        w2: "werewolf",
        a: "villager",
        b: "villager",
        c: "villager",
        s: "seer",
        g: "guard",
        m: "medium",
      };
      let next = passOthers(createTestState(roles)); // 1 日目の夜は全員 PASS
      next = skipDiscussion(next);
      for (const pId of [...next.alivePlayers]) {
        next = act(next, { type: "VOTE", target: "w1", playerId: pId });
      }
      expect(next.phase).toBe("NIGHT_ACTION");
      next = passOthers(next);
      expect(next.mediumResults.visibleTo).toEqual(["m"]);
      expect(next.mediumResults.value).toEqual([{ day: 2, target: "w1", team: "werewolf" }]);
    });
  });

  describe("reduce - day phase", () => {
    test("should transition from discussion to vote when all skip", () => {
      const state = createTestState(FIVE);
      state.phase = "DAY_DISCUSSION";
      expect(skipDiscussion(state).phase).toBe("DAY_VOTE");
    });

    test("should execute player with most votes", () => {
      const state = createTestState(FIVE);
      state.phase = "DAY_VOTE";

      // 3人がp1に投票、2人がp2に投票
      let next = state;
      for (const [voter, target] of [
        ["p2", "p1"],
        ["p3", "p1"],
        ["p4", "p1"],
        ["p5", "p2"],
        ["p1", "p2"],
      ]) {
        next = act(next, { type: "VOTE", target, playerId: voter });
      }

      // p1(人狼)が処刑される。役職は伏せたまま
      expect(next.alivePlayers).not.toContain("p1");
      const dead = next.deadPlayers.find((d) => d.playerId === "p1");
      expect(dead?.cause).toBe("executed");
      expect(dead?.role.visibleTo).toEqual([]);
      expect(next.lastExecutedPlayerId).toBe("p1");
    });

    test("同数なら投票の順番ではなく乱数で決まる", () => {
      // 同じ票の入れ方を順番だけ変えても、処刑される人は変わらない（同じシードなら）
      const executed = (order: [string, string][], seed = 7) => {
        const rng = new MersenneTwisterRNG(seed);
        const state = createTestState({ ...FIVE, p6: "villager" });
        state.phase = "DAY_VOTE";
        let next = state;
        for (const [voter, target] of order) {
          const action: WerewolfAction = { type: "VOTE", target, playerId: voter };
          expect(RealWerewolfRuleset.isValidAction(next, action)).toBe(true);
          next = RealWerewolfRuleset.reduce(next, action, rng);
        }
        return next.lastExecutedPlayerId;
      };
      const votes: [string, string][] = [
        ["p1", "p2"],
        ["p2", "p3"],
        ["p3", "p2"],
        ["p4", "p3"],
        ["p5", "p2"],
        ["p6", "p3"],
      ];
      const a = executed(votes);
      expect(["p2", "p3"]).toContain(a ?? "");
      expect(executed([...votes].reverse())).toBe(a);
      // シードが変われば、同数のどちらも処刑されうる
      const outcomes = new Set(Array.from({ length: 20 }, (_, seed) => executed(votes, seed)));
      expect([...outcomes].sort()).toEqual(["p2", "p3"]);
    });

    test("全員棄権なら処刑なし", () => {
      const state = createTestState(FIVE);
      state.phase = "DAY_VOTE";
      let next = state;
      for (const pId of playerIds) next = act(next, { type: "PASS", playerId: pId });
      expect(next.lastExecutedPlayerId).toBeNull();
      expect(next.alivePlayers).toHaveLength(5);
      expect(next.phase).toBe("NIGHT_ACTION");
      expect(next.day).toBe(2);
      // 前日の投票は次の投票まで残る
      expect(next.votes).toEqual({ p1: null, p2: null, p3: null, p4: null, p5: null });
    });
  });

  describe("離脱と時間切れ", () => {
    test("対局中の離脱は死亡扱いにして続ける。残りが行動済みなら次へ進む", () => {
      const state = createTestState({ ...FIVE, p6: "villager" });
      state.phase = "DAY_VOTE";
      let next = state;
      for (const pId of ["p1", "p2", "p3", "p4", "p5"]) {
        next = act(next, { type: "VOTE", target: "p1", playerId: pId });
      }
      expect(next.phase).toBe("DAY_VOTE"); // p6 がまだ
      next = act(next, { type: "LEAVE", playerId: "p6" });
      expect(next.deadPlayers.map((d) => [d.playerId, d.cause])).toEqual([
        ["p6", "left"],
        ["p1", "executed"],
      ]);
      expect(WerewolfRuleset.checkWinCondition(next).isFinished).toBe(true);
    });

    test("死者の離脱も受け付ける（対局を止めない）", () => {
      const state = createTestState(FIVE);
      state.alivePlayers = ["p1", "p3", "p4", "p5"];
      const next = act(state, { type: "LEAVE", playerId: "p2" });
      expect(next.alivePlayers).toEqual(["p1", "p3", "p4", "p5"]);
    });

    test("時間切れは議論の打ち切り・夜の PASS・投票の棄権になる", () => {
      const state = createTestState(FIVE);
      expect(WerewolfRuleset.getTimeoutAction!(state, "p1")).toEqual({ type: "PASS" });
      state.phase = "DAY_DISCUSSION";
      expect(WerewolfRuleset.getTimeoutAction!(state, "p1")).toEqual({ type: "SKIP_DISCUSSION" });
      state.phase = "DAY_VOTE";
      expect(WerewolfRuleset.getTimeoutAction!(state, "p1")).toEqual({ type: "PASS" });
    });
  });

  describe("explainInvalidAction", () => {
    test("夜の手が通らない理由を本人に返す", () => {
      const state = createTestState({ ...FIVE, p2: "werewolf", p5: "guard" });
      state.lastGuardTarget.value = "p3";
      state.alivePlayers = ["p1", "p2", "p3", "p4", "p5"];
      const why = (playerId: string, target: string) =>
        WerewolfRuleset.explainInvalidAction!(state, { type: "NIGHT_ACTION", playerId, target })
          ?.code;
      expect(why("p1", "p2")).toBe("WOLF_TARGET");
      expect(why("p4", "p4")).toBe("SELF_TARGET");
      expect(why("p5", "p3")).toBe("GUARD_REPEAT");
      expect(why("p3", "p1")).toBe("NO_NIGHT_TARGET");
      expect(why("p4", "ghost")).toBe("TARGET_DEAD");
      expect(why("p4", "p1")).toBeUndefined();
    });
  });

  describe("マスク済みの状態（画面が getLegalActions を呼ぶ）", () => {
    test("騎士の合法手は、伏せた後の状態でも前夜の護衛先を除く", () => {
      const state = createTestState({ ...FIVE, p5: "guard" });
      state.lastGuardTarget.value = "p2";
      // getMaskedState と同じく、見える Secret を中身に、見えないものを伏せた値に置き換える
      const masked = {
        ...state,
        roles: Object.fromEntries(
          Object.entries(state.roles).map(([id, r]) => [id, id === "p5" ? r.value : "unknown"]),
        ),
        nightActions: {},
        lastGuardTarget: "p2",
      } as unknown as WerewolfState;
      const targets = WerewolfRuleset.getLegalActions(masked, "p5").map((a) => a.target);
      expect(targets.sort()).toEqual(["p1", "p3", "p4"]);
    });
  });

  describe("checkWinCondition", () => {
    test("village wins when all werewolves are dead", () => {
      const state = createTestState(FIVE);
      state.alivePlayers = ["p2", "p3", "p4", "p5"]; // 人狼p1は死亡
      const result = WerewolfRuleset.checkWinCondition(state);
      expect(result.isFinished).toBe(true);
      expect(result.winnerIds).toContain("p2");
      expect(result.winnerIds).toContain("p4");
      expect(result.winnerIds).not.toContain("p1");
    });

    test("werewolves win when they outnumber villagers", () => {
      const state = createTestState(FIVE);
      state.alivePlayers = ["p1", "p2"]; // 人狼1:村人1 → 人狼勝利
      const result = WerewolfRuleset.checkWinCondition(state);
      expect(result.isFinished).toBe(true);
      expect(result.winnerIds).toContain("p1");
    });

    test("game continues when both sides are alive and unbalanced", () => {
      const state = createTestState(FIVE);
      state.alivePlayers = ["p1", "p2", "p3", "p4"]; // 人狼1:村人3 → 継続
      expect(WerewolfRuleset.checkWinCondition(state).isFinished).toBe(false);
    });

    test("終局で役職・死者の役職・占い結果を公開する", () => {
      const state = createTestState(FIVE);
      state.deadPlayers = [
        {
          playerId: "p2",
          role: { __isSecret: true, value: "villager", visibleTo: [] },
          cause: "attacked",
          day: 1,
        },
      ];
      const done = WerewolfRuleset.applyWinResult!(state, { isFinished: true });
      expect(done.roles.p1.visibleTo).toEqual(["*"]);
      expect(done.deadPlayers[0].role.visibleTo).toEqual(["*"]);
      expect(done.seerResults.visibleTo).toEqual(["*"]);
    });
  });

  describe("getLegalActions", () => {
    test("werewolf should get night actions for non-werewolf targets", () => {
      const actions = WerewolfRuleset.getLegalActions(createTestState(FIVE), "p1");
      expect(actions.length).toBeGreaterThan(0);
      expect(actions.every((a) => a.type === "NIGHT_ACTION")).toBe(true);
      expect(actions.some((a) => a.target === "p1")).toBe(false);
    });

    test("villager only has PASS at night", () => {
      const actions = WerewolfRuleset.getLegalActions(createTestState(FIVE), "p2");
      expect(actions).toEqual([{ type: "PASS", playerId: "p2" }]);
    });

    test("should return vote actions during DAY_VOTE phase", () => {
      const state = createTestState(FIVE);
      state.phase = "DAY_VOTE";
      const actions = WerewolfRuleset.getLegalActions(state, "p2");
      expect(actions.length).toBeGreaterThan(0);
      expect(actions.every((a) => a.type === "VOTE")).toBe(true);
    });

    test("should return skip discussion action during DAY_DISCUSSION", () => {
      const state = createTestState(FIVE);
      state.phase = "DAY_DISCUSSION";
      expect(WerewolfRuleset.getLegalActions(state, "p2")).toEqual([
        { type: "SKIP_DISCUSSION", playerId: "p2" },
      ]);
    });
  });

  describe("full game simulation", () => {
    test("village wins by executing the werewolf", () => {
      // === Night 1 ===
      let next = act(createTestState(FIVE), {
        type: "NIGHT_ACTION",
        target: "p2",
        playerId: "p1",
      });
      next = act(next, { type: "NIGHT_ACTION", target: "p1", playerId: "p4" });
      next = passOthers(next, "p1", "p4");
      expect(next.phase).toBe("DAY_DISCUSSION");
      expect(next.alivePlayers).not.toContain("p2");

      // === Day 1 ===
      next = skipDiscussion(next);
      expect(next.phase).toBe("DAY_VOTE");
      for (const pId of [...next.alivePlayers]) {
        next = act(next, { type: "VOTE", target: "p1", playerId: pId });
      }

      // 人狼p1が処刑され、村人陣営の勝利
      expect(next.alivePlayers).not.toContain("p1");
      const result = WerewolfRuleset.checkWinCondition(next);
      expect(result.isFinished).toBe(true);
      expect(result.winnerIds).not.toContain("p1");
      expect(result.message).toContain("村人陣営の勝利");
    });
  });
});
