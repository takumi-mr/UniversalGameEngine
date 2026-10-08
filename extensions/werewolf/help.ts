// extensions/werewolf/help.ts
//
// ヘルプの図解・チュートリアル・この部屋のルール（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / roomRules。
// 局面は 8 人（既定の席の数）。配役はランダムなので、ここで決め打ちに書き換える。
// あなた（HELP_VIEWER_ID）は占い師、cpu1・cpu2 が人狼、cpu3 が騎士、cpu4 が霊媒師、cpu5〜7 が村人。
import { createSecret } from "@engine/sdk";
import { HELP_VIEWER_ID, type GameHelp } from "@engine/sdk/ui/GameUI";
import {
  roleComposition,
  type WerewolfAction,
  type WerewolfRole,
  type WerewolfState,
} from "@engine/ext-werewolf/rules/WerewolfRuleset";

const YOU = HELP_VIEWER_ID;
const SEER_CAST: Record<string, WerewolfRole> = {
  [YOU]: "seer",
  cpu1: "werewolf",
  cpu2: "werewolf",
  cpu3: "guard",
  cpu4: "medium",
  cpu5: "villager",
  cpu6: "villager",
  cpu7: "villager",
};
// 人狼の視点の図解: あなたと cpu1 が人狼
const WOLF_CAST: Record<string, WerewolfRole> = {
  ...SEER_CAST,
  [YOU]: "werewolf",
  cpu2: "seer",
};

/** 配役を書き換え、役職ごとの Secret の公開先をそろえる */
function withCast(state: WerewolfState, cast: Record<string, WerewolfRole>): WerewolfState {
  const holders = (role: WerewolfRole) => state.playerIds.filter((id) => cast[id] === role);
  const wolves = holders("werewolf");
  for (const id of state.playerIds) {
    state.roles[id] = createSecret(cast[id]!, cast[id] === "werewolf" ? wolves : [id], "unknown");
  }
  state.wolfVotes = createSecret({}, wolves, {});
  state.seerResults = createSecret([], holders("seer"), []);
  state.mediumResults = createSecret([], holders("medium"), []);
  state.lastGuardTarget = createSecret(null, holders("guard"), null);
  return state;
}

const night = (playerId: string, target: string): WerewolfAction => ({
  type: "NIGHT_ACTION",
  playerId,
  target,
});
const pass = (playerId: string): WerewolfAction => ({ type: "PASS", playerId });
const skip = (playerId: string): WerewolfAction => ({ type: "SKIP_DISCUSSION", playerId });
const vote = (playerId: string, target: string): WerewolfAction => ({
  type: "VOTE",
  playerId,
  target,
});
const others = (state: WerewolfState) => state.alivePlayers.filter((id) => id !== YOU);

export const werewolfHelp: GameHelp<WerewolfState, WerewolfAction> = {
  icons: {
    summary: "mdi-moon-waning-crescent",
    flow: "mdi-sync",
    roles: "mdi-account-group-outline",
    win: "mdi-trophy-outline",
    tips: "mdi-lightbulb-on-outline",
  },
  diagrams: {
    // 占い師の夜: 前夜の占い結果が手元に残っていて、今夜も 1 人を占う
    seer: {
      setup: (ctx) => {
        const state = withCast(ctx.start(), SEER_CAST);
        state.day = 2;
        state.seerResults.value = [{ day: 1, target: "cpu5", team: "village" }];
        state.deadPlayers = [
          {
            playerId: "cpu6",
            role: createSecret("villager", [], "unknown"),
            cause: "attacked",
            day: 1,
          },
        ];
        state.alivePlayers = state.alivePlayers.filter((id) => id !== "cpu6");
        state.activePlayers = [...state.alivePlayers];
        return state;
      },
      hint: night(YOU, "cpu1"),
    },
    // 人狼の夜: 仲間の人狼が先に選んだ襲撃先が見える
    wolf: {
      setup: (ctx) => {
        const state = withCast(ctx.start(), WOLF_CAST);
        state.wolfVotes.value = { cpu1: "cpu2" };
        state.activePlayers = state.alivePlayers.filter((id) => id !== "cpu1");
        return state;
      },
      hint: night(YOU, "cpu2"),
    },
    // 昼の投票: 誰が誰に入れたかは全員に見える
    vote: {
      setup: (ctx) => {
        const state = withCast(ctx.start(), SEER_CAST);
        state.phase = "DAY_VOTE";
        state.votes = { cpu3: "cpu1", cpu4: "cpu1", cpu5: "cpu2", cpu1: "cpu5" };
        state.activePlayers = state.alivePlayers.filter((id) => !(id in state.votes));
        return state;
      },
      hint: vote(YOU, "cpu1"),
    },
  },
  tutorials: {
    // 占い師として 1 日を通す: 夜に占う → 朝 → 議論 → 投票で人狼を処刑
    first_day: {
      setup: (ctx) => withCast(ctx.start(), SEER_CAST),
      steps: [
        { id: "intro" },
        {
          id: "divine",
          expect: (a) => a.type === "NIGHT_ACTION" && a.target === "cpu1",
          hint: night(YOU, "cpu1"),
          // 人狼 2 人は cpu5 を襲い、騎士は cpu6 を守る。残りは PASS
          reply: (state) =>
            others(state).map((id) =>
              id === "cpu1" || id === "cpu2"
                ? night(id, "cpu5")
                : id === "cpu3"
                  ? night(id, "cpu6")
                  : pass(id),
            ),
        },
        {
          id: "morning",
          expect: (a) => a.type === "SKIP_DISCUSSION",
          hint: skip(YOU),
          reply: (state) => others(state).map(skip),
        },
        {
          id: "vote",
          expect: (a) => a.type === "VOTE" && a.target === "cpu1",
          hint: vote(YOU, "cpu1"),
          // 人狼の 2 人だけがあなたに入れ、残りはあなたを信じて cpu1 に入れる
          reply: (state) =>
            others(state).map((id) =>
              id === "cpu1" || id === "cpu2" ? vote(id, YOU) : vote(id, "cpu1"),
            ),
        },
      ],
    },
  },
  // この部屋の人数と役職の内訳（開始前は席の数で数える）
  roomRules: (state) => {
    const n =
      state.playerIds.length > 0 ? state.playerIds.length : Object.keys(state.players ?? {}).length;
    const roles = roleComposition(n);
    const count = (role: WerewolfRole) => roles.filter((r) => r === role).length;
    return [
      {
        key: "composition",
        params: {
          n,
          werewolf: count("werewolf"),
          seer: count("seer"),
          guard: count("guard"),
          medium: count("medium"),
          villager: count("villager"),
        },
      },
    ];
  },
};
