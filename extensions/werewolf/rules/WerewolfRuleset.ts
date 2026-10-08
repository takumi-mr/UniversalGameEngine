// extensions/werewolf/rules/WerewolfRuleset.ts
import { z } from "zod";
import {
  requireRng,
  createSecret,
  isSecret,
  type Secret,
  type BaseGameState,
  type BaseGameAction,
  type GameRuleset,
  type IGameRNG,
} from "@engine/sdk";

// --- 型定義 ---

/** 役職 */
export type WerewolfRole = "villager" | "werewolf" | "seer" | "guard" | "medium";

/** 陣営 */
export type WerewolfTeam = "village" | "werewolf";

/** ゲームフェーズ */
export type WerewolfPhase =
  | "NIGHT_ACTION" // 夜：生存者全員が行動する（村人・霊媒師は PASS）
  | "DAY_DISCUSSION" // 昼：議論（全員がスキップでVOTEへ）
  | "DAY_VOTE" // 昼：処刑対象の投票
  | "DAY_VOTE_RESULT"; // 昼：投票結果発表（決着したときだけこのフェーズで止まる）

/** 最少人数（GameDefinition.minPlayers と同じ） */
export const MIN_PLAYERS = 5;
/** 最多人数（GameDefinition.maxPlayers と同じ） */
export const MAX_PLAYERS = 15;
/** 部屋の席の数の既定値 */
export const DEFAULT_SEATS = 8;

/** 死亡情報。役職は伏せたまま（終局で公開する）。霊媒師だけが処刑された人の陣営を知る */
export interface DeadPlayer {
  playerId: string;
  role: Secret<WerewolfRole>;
  cause: "attacked" | "executed" | "left";
  day: number;
}

/** 夜の行動。target が null なら何もしない（村人・霊媒師、時間切れ） */
export interface NightAction {
  role: WerewolfRole;
  target: string | null;
}

/** 前夜の結果（公開情報）。護衛が成功したかは公開しない（「平和な朝」としか分からない） */
export interface NightResult {
  attackedPlayerId: string | null;
}

/** 占い結果 */
export interface SeerResult {
  day: number;
  target: string;
  team: WerewolfTeam;
}

/** 霊媒結果 */
export interface MediumResult {
  day: number;
  target: string;
  team: WerewolfTeam;
}

/** ゲーム状態 */
export interface WerewolfState extends BaseGameState {
  playerIds: string[];
  roles: Record<string, Secret<WerewolfRole>>;
  phase: WerewolfPhase;
  day: number;
  alivePlayers: string[];
  deadPlayers: DeadPlayer[];

  // 夜の行動（誰にも見せない。Record ごと包むので、誰が行動したかもキーから分からない）
  nightActions: Secret<Record<string, NightAction>>;

  // 人狼の襲撃先の希望（人狼同士だけが見える。後から行動する人狼が合わせられるように）
  wolfVotes: Secret<Record<string, string>>;

  // 投票（公開）。null は棄権。次の投票が始まるまで前日の投票を残す
  votes: Record<string, string | null>;

  // 前夜の結果
  lastNightResult: NightResult | null;

  // 占い師の結果履歴（占い師本人のみ閲覧可）
  seerResults: Secret<SeerResult[]>;

  // 霊媒師の結果履歴（霊媒師本人のみ閲覧可）
  mediumResults: Secret<MediumResult[]>;

  // 直前に処刑されたプレイヤー（公開）
  lastExecutedPlayerId: string | null;

  // 前夜の護衛対象（連続護衛禁止用。騎士本人のみ閲覧可）
  lastGuardTarget: Secret<string | null>;
}

/** アクション */
export interface WerewolfAction extends BaseGameAction {
  /**
   * PASS: この局面で何もしない（夜の村人・霊媒師の行動、投票の棄権、時間切れ）。
   * LEAVE: エンジンの組み込み離席（サーバーだけが送る）。対局中は死亡扱いにして対局を続ける
   */
  type: "NIGHT_ACTION" | "VOTE" | "SKIP_DISCUSSION" | "PASS" | "START" | "LEAVE";
  target?: string;
}

// --- ヘルパー関数 ---

/** 役職から陣営を取得 */
export function getTeam(role: WerewolfRole): WerewolfTeam {
  return role === "werewolf" ? "werewolf" : "village";
}

/** 人数ごとの役職の内訳（並びは人狼・占い師・騎士・霊媒師・村人の順。ヘルプの「この部屋のルール」も使う） */
export function roleComposition(n: number): WerewolfRole[] {
  const roles: WerewolfRole[] = [];

  // 人狼の数を決定（5-7人: 1人、8-11人: 2人、12人以上: 3人）
  let werewolfCount: number;
  if (n <= 7) {
    werewolfCount = 1;
  } else if (n <= 11) {
    werewolfCount = 2;
  } else {
    werewolfCount = 3;
  }

  // 必須役職を追加
  for (let i = 0; i < werewolfCount; i++) {
    roles.push("werewolf");
  }
  roles.push("seer"); // 占い師は必須

  // 人数に余裕があれば追加役職
  if (n >= 6) roles.push("guard"); // 騎士
  if (n >= 7) roles.push("medium"); // 霊媒師

  // 残りは村人で埋める
  while (roles.length < n) {
    roles.push("villager");
  }
  return roles;
}

/** プレイヤー数に応じた役職配分を決定 */
function assignRoles(playerIds: string[], rng?: IGameRNG): Record<string, WerewolfRole> {
  const roles = roleComposition(playerIds.length);

  // シャッフル（Fisher-Yates）
  for (let i = roles.length - 1; i > 0; i--) {
    const j = requireRng(rng).nextInt(0, i);
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }

  // プレイヤーに割り当て
  const assignment: Record<string, WerewolfRole> = {};
  for (let i = 0; i < playerIds.length; i++) {
    assignment[playerIds[i]] = roles[i];
  }
  return assignment;
}

/**
 * Secret の中身。サーバーでは Secret のまま、画面（getMaskedState 済み）では中身か伏せた値に展開されて届く。
 * 画面も isValidAction / getLegalActions を呼ぶ（useGameSession）ので、手の判定に使う値は両方を読む
 */
function open<T>(secret: Secret<T> | T): T {
  return isSecret(secret) ? (secret.value as T) : secret;
}

/** 夜に相手を選ぶ役職かどうか（村人・霊媒師は PASS だけ） */
function hasNightTarget(role: WerewolfRole): boolean {
  return role === "werewolf" || role === "seer" || role === "guard";
}

/** 役職を持つプレイヤー（Secret の公開先を決める） */
function playersWithRole(state: WerewolfState, role: WerewolfRole): string[] {
  return state.playerIds.filter((id) => state.roles[id]?.value === role);
}

/** 最多のものを選ぶ。同数なら乱数で 1 つ選ぶ（並びは ID 順にそろえ、着手の順番に左右されないようにする） */
function pickMostVoted(targets: string[], rng?: IGameRNG): string | null {
  const tally: Record<string, number> = {};
  for (const target of targets) {
    tally[target] = (tally[target] || 0) + 1;
  }
  const max = Math.max(0, ...Object.values(tally));
  if (max === 0) return null;
  const top = Object.keys(tally)
    .filter((t) => tally[t] === max)
    .sort();
  return top.length === 1 ? top[0] : top[requireRng(rng).nextInt(0, top.length - 1)];
}

/** プレイヤーを死亡させる（役職は伏せたまま記録する） */
function kill(state: WerewolfState, playerId: string, cause: DeadPlayer["cause"]): void {
  state.alivePlayers = state.alivePlayers.filter((id) => id !== playerId);
  state.activePlayers = (state.activePlayers ?? []).filter((id) => id !== playerId);
  state.deadPlayers.push({
    playerId,
    role: createSecret(state.roles[playerId].value, [], "unknown"),
    cause,
    day: state.day,
  });
}

/** 夜を始める: 生存者全員が行動する（行動しない役職も PASS を出すので、手番から役職が割れない） */
function startNight(state: WerewolfState): void {
  state.phase = "NIGHT_ACTION";
  state.lastNightResult = null;
  state.nightActions = createSecret({}, [], {});
  state.wolfVotes = createSecret({}, playersWithRole(state, "werewolf"), {});
  state.activePlayers = [...state.alivePlayers];
}

/** 夜の行動をまとめて解決し、昼の議論へ進める */
function resolveNight(state: WerewolfState, rng?: IGameRNG): void {
  const actions = state.nightActions.value;
  const actorsOf = (role: WerewolfRole) =>
    state.alivePlayers.filter((id) => state.roles[id].value === role && actions[id]);

  // 襲撃先: 生存している人狼の希望の多数決（同数なら乱数）。全員 PASS なら襲撃なし
  const wolfTargets = actorsOf("werewolf")
    .map((id) => actions[id].target)
    .filter((t): t is string => !!t && state.alivePlayers.includes(t));
  const attackTarget = pickMostVoted(wolfTargets, rng);

  // 護衛先（騎士が PASS なら護衛なし。連続護衛の制限も解ける）
  const guardTargets = actorsOf("guard").map((id) => actions[id].target);
  const guardTarget = guardTargets.find((t): t is string => !!t) ?? null;
  if (actorsOf("guard").length > 0) state.lastGuardTarget.value = guardTarget;

  // 占い（襲撃より前に解決するので、襲われた占い師も結果を受け取る）
  for (const seerId of actorsOf("seer")) {
    const target = actions[seerId].target;
    if (!target) continue;
    state.seerResults.value.push({
      day: state.day,
      target,
      team: getTeam(state.roles[target].value),
    });
  }

  // 霊媒（前日に処刑されたプレイヤーの陣営）
  if (state.lastExecutedPlayerId && actorsOf("medium").length > 0) {
    state.mediumResults.value.push({
      day: state.day,
      target: state.lastExecutedPlayerId,
      team: getTeam(state.roles[state.lastExecutedPlayerId].value),
    });
  }

  // 襲撃
  const attackedPlayerId =
    attackTarget !== null && attackTarget !== guardTarget ? attackTarget : null;
  if (attackedPlayerId) kill(state, attackedPlayerId, "attacked");
  state.lastNightResult = { attackedPlayerId };

  // 昼の議論フェーズへ
  state.phase = "DAY_DISCUSSION";
  state.activePlayers = [...state.alivePlayers];
  state.nightActions = createSecret({}, [], {});
  state.wolfVotes = createSecret({}, playersWithRole(state, "werewolf"), {});
}

/** 投票を締めて処刑し、決着していなければ次の夜へ進める */
function resolveVote(state: WerewolfState, rng?: IGameRNG): void {
  // 棄権（null）は数えない。同数なら乱数で 1 人、全員棄権なら処刑なし
  const targets = Object.values(state.votes).filter(
    (t): t is string => !!t && state.alivePlayers.includes(t),
  );
  const executedId = pickMostVoted(targets, rng);
  if (executedId) kill(state, executedId, "executed");
  state.lastExecutedPlayerId = executedId;

  // 決着したらここで止める（エンジンが checkWinCondition → applyWinResult する）
  state.phase = "DAY_VOTE_RESULT";
  state.activePlayers = [];
  if (!WerewolfRuleset.checkWinCondition(state).isFinished) {
    state.day += 1;
    startNight(state);
  }
}

/** 今のフェーズで全員が行動し終えていれば次へ進める（着手のあと・離脱のあとに呼ぶ） */
function advanceIfComplete(state: WerewolfState, rng?: IGameRNG): void {
  switch (state.phase) {
    case "NIGHT_ACTION":
      if (state.alivePlayers.every((id) => id in state.nightActions.value))
        resolveNight(state, rng);
      break;
    case "DAY_DISCUSSION":
      if ((state.activePlayers ?? []).length === 0) {
        state.phase = "DAY_VOTE";
        state.activePlayers = [...state.alivePlayers];
        state.votes = {};
      }
      break;
    case "DAY_VOTE":
      if (state.alivePlayers.every((id) => id in state.votes)) resolveVote(state, rng);
      break;
    case "DAY_VOTE_RESULT":
      break;
  }
}

// --- ルールセット本体 ---

export interface WerewolfOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  playerIds?: (string | null | undefined)[];
  /** 部屋の席の数（playerIds を渡さないとき。5〜15、既定 8） */
  seats?: number;
}

/**
 * 役職配分・夜フェーズ初期化など、playerIds が揃って初めて決められるフィールド一式を組み立てる。
 * getInitialState（直接 playerIds を渡す構築・テスト・gRPC RL 用）と、
 * reduce の START 処理（本番のソケットフロー: 全員着席後に配役する）の両方から呼ばれる
 */
function buildRoleAssignment(
  playerIds: string[],
  rng?: IGameRNG,
): Pick<
  WerewolfState,
  | "playerIds"
  | "roles"
  | "activePlayers"
  | "phase"
  | "day"
  | "alivePlayers"
  | "deadPlayers"
  | "nightActions"
  | "wolfVotes"
  | "votes"
  | "lastNightResult"
  | "seerResults"
  | "mediumResults"
  | "lastExecutedPlayerId"
  | "lastGuardTarget"
> {
  // 役職配分
  const rawRoles = playerIds.length > 0 ? assignRoles(playerIds, rng) : {};
  const idsWithRole = (role: WerewolfRole) => playerIds.filter((id) => rawRoles[id] === role);

  // 人狼同士は互いの役職を見られる
  const werewolfIds = idsWithRole("werewolf");

  // Secret化: 各プレイヤーは自分の役職のみ見える。人狼同士は見えるようにする。
  const roles: Record<string, Secret<WerewolfRole>> = {};
  for (const pId of playerIds) {
    const visibleTo = rawRoles[pId] === "werewolf" ? [...werewolfIds] : [pId];
    roles[pId] = createSecret(rawRoles[pId], visibleTo, "unknown");
  }

  return {
    // 夜は生存者全員が行動する
    activePlayers: [...playerIds],
    playerIds,
    roles,
    phase: "NIGHT_ACTION",
    day: 1,
    alivePlayers: [...playerIds],
    deadPlayers: [],
    nightActions: createSecret({}, [], {}),
    wolfVotes: createSecret({}, werewolfIds, {}),
    votes: {},
    lastNightResult: null,
    seerResults: createSecret([], idsWithRole("seer"), []),
    mediumResults: createSecret([], idsWithRole("medium"), []),
    lastExecutedPlayerId: null,
    lastGuardTarget: createSecret(null, idsWithRole("guard"), null),
  };
}

/** 席の数（範囲外・未指定は既定値） */
function seatCount(options?: WerewolfOptions): number {
  const seats = options?.seats;
  return typeof seats === "number" &&
    Number.isInteger(seats) &&
    seats >= MIN_PLAYERS &&
    seats <= MAX_PLAYERS
    ? seats
    : DEFAULT_SEATS;
}

export const WerewolfRuleset: GameRuleset<WerewolfState, WerewolfAction, WerewolfOptions> = {
  getInitialState: (options?: WerewolfOptions, rng?: IGameRNG): WerewolfState => {
    const playerIds = (options?.playerIds ?? []).filter((id): id is string => !!id);

    // プレイヤースロットの設定
    const players: Record<string, string | null> =
      playerIds.length > 0
        ? playerIds.reduce(
            (acc, p, i) => ({ ...acc, [String(i + 1)]: p }),
            {} as Record<string, string | null>,
          )
        : Object.fromEntries(
            Array.from({ length: seatCount(options) }, (_, i) => [String(i + 1), null]),
          );

    return {
      status: "WAITING",
      players,
      ...buildRoleAssignment(playerIds, rng),
    };
  },

  // target はプレイヤー ID。生存者か・役職として選べる相手かは isValidAction
  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("NIGHT_ACTION"), target: z.string().min(1).max(64) }),
    z.object({ type: z.literal("VOTE"), target: z.string().min(1).max(64) }),
    z.object({ type: z.literal("SKIP_DISCUSSION") }),
    z.object({ type: z.literal("PASS") }),
    z.object({ type: z.literal("START") }),
  ]),

  isValidAction: (state: WerewolfState, action: WerewolfAction): boolean => {
    if (action.type === "START") {
      // 本番のソケットフローでは playerIds が空のまま構築され、JOIN で着席が進む。
      // 最少人数がそろったら START できる（空席は残してよい）
      return (
        state.status === "WAITING" &&
        Object.values(state.players || {}).filter(Boolean).length >= MIN_PLAYERS
      );
    }

    if (state.status !== "PLAYING") return false;

    const pId = action.playerId;
    if (!pId) return false;

    // 対局中の離脱（サーバーだけが送る）: 死亡扱いにして続ける。死者の離脱も受け付ける
    // （受け付けないとエンジンが対局ごと終わらせてしまう）
    if (action.type === "LEAVE") return state.playerIds.includes(pId);

    // 死者は行動できない。行動済み（手番から外れた）人も
    if (!state.alivePlayers.includes(pId)) return false;
    if (!state.activePlayers?.includes(pId)) return false;

    switch (action.type) {
      case "PASS":
        return state.phase !== "DAY_VOTE_RESULT";

      case "NIGHT_ACTION": {
        if (state.phase !== "NIGHT_ACTION") return false;
        if (!action.target) return false;
        if (pId in open(state.nightActions)) return false;

        const role = open(state.roles[pId]);
        // 相手を選ぶのは人狼・占い師・騎士だけ（村人・霊媒師は PASS）
        if (!hasNightTarget(role)) return false;

        const target = action.target;
        if (!state.alivePlayers.includes(target)) return false;

        if (role === "werewolf") {
          // 人狼は人狼を襲撃できない
          if (open(state.roles[target]) === "werewolf") return false;
        } else if (role === "seer") {
          // 占い師は自分を占えない
          if (target === pId) return false;
        } else if (role === "guard") {
          // 騎士は自分を護衛できない
          if (target === pId) return false;
          // 連続護衛禁止
          if (open(state.lastGuardTarget) === target) return false;
        }
        return true;
      }

      case "VOTE": {
        if (state.phase !== "DAY_VOTE") return false;
        if (!action.target) return false;
        if (pId in state.votes) return false;
        // 自分自身への投票も許可（人狼ゲームでは可能）
        return state.alivePlayers.includes(action.target);
      }

      case "SKIP_DISCUSSION":
        return state.phase === "DAY_DISCUSSION";

      default:
        return false;
    }
  },

  // 拒否の理由（本人にだけ返る）。どれも本人が知っている情報（自分の役職・公開の生死・自分の前夜の護衛先）だけで書く
  explainInvalidAction: (state, action) => {
    if (state.status !== "PLAYING" || !action.playerId) return undefined;
    if (action.type !== "NIGHT_ACTION" && action.type !== "VOTE") return undefined;
    const pId = action.playerId;
    if (!state.alivePlayers.includes(pId) || !action.target) return undefined;
    if (!state.alivePlayers.includes(action.target)) return { code: "TARGET_DEAD" };
    if (action.type !== "NIGHT_ACTION" || state.phase !== "NIGHT_ACTION") return undefined;
    const role = open(state.roles[pId]);
    if (!hasNightTarget(role)) return { code: "NO_NIGHT_TARGET" };
    if (role === "werewolf" && open(state.roles[action.target]) === "werewolf") {
      return { code: "WOLF_TARGET" };
    }
    if (role !== "werewolf" && action.target === pId) return { code: "SELF_TARGET" };
    if (role === "guard" && open(state.lastGuardTarget) === action.target) {
      return { code: "GUARD_REPEAT" };
    }
    return undefined;
  },

  reduce: (state: WerewolfState, action: WerewolfAction, rng?: IGameRNG): WerewolfState => {
    const newState = structuredClone(state);
    const pId = action.playerId!;

    if (action.type === "START") {
      // 本番のソケットフロー用: 全員着席してから（state.players）実際に役職を配る
      const playerIds = Object.values(newState.players || {}).filter(
        (p): p is string => typeof p === "string",
      );
      return {
        ...newState,
        ...buildRoleAssignment(playerIds, rng),
        status: "PLAYING",
      };
    }

    switch (action.type) {
      case "LEAVE": {
        if (!newState.alivePlayers.includes(pId)) break;
        // 出していた夜の行動・投票は取り消してから死亡させる
        delete newState.nightActions.value[pId];
        delete newState.wolfVotes.value[pId];
        if (newState.phase === "DAY_VOTE") delete newState.votes[pId];
        kill(newState, pId, "left");
        advanceIfComplete(newState, rng);
        break;
      }

      case "NIGHT_ACTION":
      case "PASS": {
        newState.activePlayers = (newState.activePlayers ?? []).filter((id) => id !== pId);
        if (newState.phase === "NIGHT_ACTION") {
          const role = newState.roles[pId].value;
          const target = action.type === "NIGHT_ACTION" ? action.target! : null;
          newState.nightActions.value[pId] = { role, target };
          if (role === "werewolf" && target) newState.wolfVotes.value[pId] = target;
        } else if (newState.phase === "DAY_VOTE") {
          newState.votes[pId] = null; // 棄権
        }
        advanceIfComplete(newState, rng);
        break;
      }

      case "SKIP_DISCUSSION": {
        newState.activePlayers = (newState.activePlayers ?? []).filter((id) => id !== pId);
        advanceIfComplete(newState, rng);
        break;
      }

      case "VOTE": {
        newState.votes[pId] = action.target!;
        newState.activePlayers = (newState.activePlayers ?? []).filter((id) => id !== pId);
        advanceIfComplete(newState, rng);
        break;
      }
    }

    return newState;
  },

  // 時間切れ: 議論は打ち切り、夜の行動・投票は何もしない（棄権）。対局は止めない
  getTimeoutAction: (state, playerId) => {
    if (state.status !== "PLAYING" || !state.alivePlayers.includes(playerId)) return null;
    return state.phase === "DAY_DISCUSSION" ? { type: "SKIP_DISCUSSION" } : { type: "PASS" };
  },

  // 夜の行動と PASS は本人以外に配信しない（中身から役職が割れる）。投票と議論の打ち切りは公開情報
  maskAction: (_state, action) =>
    action.type === "NIGHT_ACTION" || action.type === "PASS" ? null : action,

  checkWinCondition: (state: WerewolfState) => {
    const aliveWerewolves = state.alivePlayers.filter((id) => state.roles[id].value === "werewolf");
    const aliveVillagers = state.alivePlayers.filter((id) => state.roles[id].value !== "werewolf");

    // 人狼が全員いなくなったら村人陣営の勝利
    if (aliveWerewolves.length === 0) {
      return {
        isFinished: true,
        winnerIds: state.playerIds.filter((id) => getTeam(state.roles[id].value) === "village"),
        message: "村人陣営の勝利！全ての人狼が処刑されました。",
      };
    }

    // 人狼の数が村人陣営以上になったら人狼陣営の勝利
    if (aliveWerewolves.length >= aliveVillagers.length) {
      return {
        isFinished: true,
        winnerIds: state.playerIds.filter((id) => getTeam(state.roles[id].value) === "werewolf"),
        message: "人狼陣営の勝利！人狼が村を支配しました。",
      };
    }

    return { isFinished: false };
  },

  applyWinResult: (state, winResult) => {
    const newState = structuredClone(state);
    newState.status = "FINISHED";
    newState.activePlayers = [];
    newState.message = winResult.message ?? "ゲーム終了";

    // ゲーム終了時に全員の役職・死者の役職・占い / 霊媒の結果を公開
    const reveal = <T>(secret: Secret<T>): Secret<T> => createSecret(secret.value, ["*"]);
    for (const pId of newState.playerIds) {
      newState.roles[pId] = reveal(newState.roles[pId]);
    }
    newState.deadPlayers = newState.deadPlayers.map((d) => ({ ...d, role: reveal(d.role) }));
    newState.seerResults = reveal(newState.seerResults);
    newState.mediumResults = reveal(newState.mediumResults);

    return newState;
  },

  getLegalActions: (state: WerewolfState, playerId: string): WerewolfAction[] => {
    if (state.status !== "PLAYING") return [];
    if (!state.alivePlayers.includes(playerId)) return [];
    if (!state.activePlayers?.includes(playerId)) return [];

    const candidates = (type: "NIGHT_ACTION" | "VOTE") =>
      state.alivePlayers
        .map((target): WerewolfAction => ({ type, target, playerId }))
        .filter((action) => WerewolfRuleset.isValidAction(state, action));

    switch (state.phase) {
      case "NIGHT_ACTION": {
        // 相手を選ぶ役職は相手を選ぶ（PASS も指せるが、AI には選ばせない）。村人・霊媒師は PASS だけ
        const role = open(state.roles[playerId]);
        if (!hasNightTarget(role)) return [{ type: "PASS", playerId }];
        const actions = candidates("NIGHT_ACTION");
        return actions.length > 0 ? actions : [{ type: "PASS", playerId }];
      }

      case "DAY_DISCUSSION":
        return [{ type: "SKIP_DISCUSSION", playerId }];

      case "DAY_VOTE":
        return candidates("VOTE");

      default:
        return [];
    }
  },
};
