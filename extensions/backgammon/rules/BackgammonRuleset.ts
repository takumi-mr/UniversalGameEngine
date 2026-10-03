// extensions/backgammon/rules/BackgammonRuleset.ts
//
// バックギャモン（2 人）。盤は 24 のポイント（index 0〜23）。
// - 白（席 "1"）は 23 → 0 の向きに進み、ホームは 0〜5、0 より先へ出すとベアオフ。
// - 黒（席 "-1"）は 0 → 23 の向きに進み、ホームは 18〜23、23 より先へ出すとベアオフ。
// points[i] > 0 は白の駒の数、< 0 は黒の駒の数（絶対値）。
// 手番は「ROLL（ダイスを振る）→ MOVE（ダイス 1 つ分ずつ駒を動かす）」。
// 最初の手番は START で決める（互いに 1 個ずつ振って大きい方が先手、その 2 つの目で動く）。
// ダブリングキューブ: 振る前にキューブを持っている側（最初はどちらでも）が DOUBLE を申し込め、
// 相手は TAKE（キューブの値を倍にして受け取る）か DROP（その時点の値で負け）を選ぶ（phase "DOUBLE"）。
// 得点はキューブの値 × シングル 1 / ギャモン 2 / バックギャモン 3（score）。勝敗（winnerIds）は 1 局で決まる。
// 何局も続けるマッチ戦（クロフォードルールなど）は扱わない。
import { z } from "zod";
import {
  requireRng,
  type BaseGameAction,
  type BaseGameState,
  type GameRuleset,
  type IGameRNG,
} from "@engine/sdk";

export type Side = 1 | -1;
export const WHITE: Side = 1;
export const BLACK: Side = -1;

/** 1 人あたりの駒の数 */
export const CHECKERS = 15;
/** バーから動かすときの from */
export const BAR = "bar";
/** ベアオフ（盤の外へ出す）ときの移動先 */
export const OFF = "off";

export type WinType = "single" | "gammon" | "backgammon";

/** キューブの最大値 */
export const MAX_CUBE = 64;

export interface BackgammonOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  /** ダブリングキューブを使う（既定 true） */
  doublingCube?: boolean;
}

export interface BackgammonState extends BaseGameState {
  /** 長さ 24。正 = 白の駒数、負 = 黒の駒数 */
  points: number[];
  /** バー（打たれて盤の外に出された駒）の数 */
  bar: Record<Side, number>;
  /** ベアオフした駒の数 */
  off: Record<Side, number>;
  turn: Side;
  /**
   * ROLL: ダイスを振る前（キューブを持っていればダブルもできる）、
   * MOVE: 振った目で動かしている途中、DOUBLE: turn の側がダブルを申し込み、相手の返事を待っている
   */
  phase: "ROLL" | "MOVE" | "DOUBLE";
  /** 最後に振ったダイス（ゾロ目なら 4 つ）。誰が振ったかは diceBy */
  dice: number[];
  /** dice のうちまだ使っていない目 */
  remaining: number[];
  diceBy: Side | null;
  /** 開始時の振り分け（先手決め）の目 */
  openingRoll?: Record<Side, number>;
  /** 振ったが動かせる駒が無く、手番を渡した側（表示用。次に誰かが振ると消える） */
  blocked?: Side;
  /** ダブリングキューブを使うか（作成時のオプション） */
  cubeEnabled: boolean;
  /** キューブの値と持ち主（null = 真ん中。どちらもダブルできる） */
  cube: { value: number; owner: Side | null };
  resignedBy?: Side;
  /** ダブルを断って負けた側 */
  droppedBy?: Side;
  winner?: Side;
  winType?: WinType;
  /** 勝った側の得点（キューブの値 × 勝ち方）。引き分けは 0 */
  score?: number;
}

export type BackgammonAction = BaseGameAction &
  (
    | { type: "START" }
    | { type: "ROLL" }
    | { type: "MOVE"; from: number | typeof BAR; die: number }
    | { type: "DOUBLE" }
    | { type: "TAKE" }
    | { type: "DROP" }
    | { type: "RESIGN" }
  );

export type MoveAction = Extract<BackgammonAction, { type: "MOVE" }>;

/** 動かした結果の移動先（ポイントの index かベアオフ） */
export type Destination = number | typeof OFF;

/** 開始時の配置（白の視点。黒は 23 - i に鏡写し） */
const WHITE_START: Record<number, number> = { 23: 2, 12: 5, 7: 3, 5: 5 };

export function initialPoints(): number[] {
  const points = new Array<number>(24).fill(0);
  for (const [i, n] of Object.entries(WHITE_START)) {
    points[Number(i)] = n;
    points[23 - Number(i)] = -n;
  }
  return points;
}

/** そのポイントにある side の駒の数 */
export function countAt(points: number[], index: number, side: Side): number {
  const v = points[index] * side;
  return v > 0 ? v : 0;
}

/** side のホーム（ベアオフ前に全駒を集める 6 ポイント） */
export function homeRange(side: Side): number[] {
  return side === WHITE ? [0, 1, 2, 3, 4, 5] : [18, 19, 20, 21, 22, 23];
}

/** バーから入るときの移動先 */
function entryPoint(side: Side, die: number): number {
  return side === WHITE ? 24 - die : die - 1;
}

/** side から見たポイント番号（1〜24。ベアオフまでの残りの目） */
export function pipOf(side: Side, index: number): number {
  return side === WHITE ? index + 1 : 24 - index;
}

/** side の残りの目の合計（ピップカウント） */
export function pipCount(state: BackgammonState, side: Side): number {
  let total = state.bar[side] * 25;
  for (let i = 0; i < 24; i++) total += countAt(state.points, i, side) * pipOf(side, i);
  return total;
}

/** side の全駒がホームにある（ベアオフできる） */
export function allHome(state: BackgammonState, side: Side): boolean {
  if (state.bar[side] > 0) return false;
  const home = homeRange(side);
  for (let i = 0; i < 24; i++) {
    if (!home.includes(i) && countAt(state.points, i, side) > 0) return false;
  }
  return true;
}

/** 1 つの目で from の駒を動かした先。動かせなければ null（ゲーム全体の制約 = 目を最大限使う、は見ない） */
export function destinationOf(
  state: BackgammonState,
  side: Side,
  from: number | typeof BAR,
  die: number,
): Destination | null {
  if (from === BAR) {
    if (state.bar[side] === 0) return null;
    const to = entryPoint(side, die);
    return countAt(state.points, to, -side as Side) >= 2 ? null : to;
  }
  // バーに駒があるうちは盤上の駒を動かせない
  if (state.bar[side] > 0) return null;
  if (countAt(state.points, from, side) === 0) return null;
  const to = from - side * die;
  if (to >= 0 && to <= 23) {
    return countAt(state.points, to, -side as Side) >= 2 ? null : to;
  }
  // ベアオフ: 全駒がホームにあること。ちょうどの目か、それより奥に駒が無ければ大きい目でも出せる
  if (!allHome(state, side)) return null;
  const exact = side === WHITE ? to === -1 : to === 24;
  if (exact) return OFF;
  const farther = side === WHITE ? [from + 1, 5] : [18, from - 1];
  for (let i = farther[0]; i <= farther[1]; i++) {
    if (countAt(state.points, i, side) > 0) return null;
  }
  return OFF;
}

/** 目を最大限使う制約を見ない、1 つの目で動かせる手の一覧 */
function singleMoves(state: BackgammonState, side: Side, die: number): (number | typeof BAR)[] {
  if (state.bar[side] > 0) return destinationOf(state, side, BAR, die) === null ? [] : [BAR];
  const froms: number[] = [];
  for (let i = 0; i < 24; i++) {
    if (destinationOf(state, side, i, die) !== null) froms.push(i);
  }
  return froms;
}

/** 駒を 1 つ動かす（state を書き換える。打った場合は相手の駒をバーへ） */
function applyMove(state: BackgammonState, side: Side, from: number | typeof BAR, die: number) {
  const to = destinationOf(state, side, from, die);
  if (to === null) return;
  if (from === BAR) state.bar[side] -= 1;
  else state.points[from] -= side;
  if (to === OFF) {
    state.off[side] += 1;
    return;
  }
  if (countAt(state.points, to, -side as Side) === 1) {
    state.points[to] = 0;
    state.bar[-side as Side] += 1;
  }
  state.points[to] += side;
}

/** 探索用の軽い複製（points / bar / off だけ） */
function cloneBoard(state: BackgammonState): BackgammonState {
  return {
    ...state,
    points: state.points.slice(),
    bar: { ...state.bar },
    off: { ...state.off },
  };
}

function removeDie(dice: number[], die: number): number[] {
  const i = dice.indexOf(die);
  return i < 0 ? dice : [...dice.slice(0, i), ...dice.slice(i + 1)];
}

/** 残りの目で続けて動かせる最大の数（全部使えた時点で打ち切る） */
function maxDepth(state: BackgammonState, side: Side, dice: number[]): number {
  if (dice.length === 0 || state.off[side] === CHECKERS) return 0;
  let best = 0;
  for (const die of new Set(dice)) {
    for (const from of singleMoves(state, side, die)) {
      const next = cloneBoard(state);
      applyMove(next, side, from, die);
      const depth = 1 + maxDepth(next, side, removeDie(dice, die));
      if (depth > best) best = depth;
      if (best === dice.length) return best;
    }
  }
  return best;
}

/**
 * いま動かせる手（MOVE の from と die）。ルール上の制約:
 * - 使える目はできるだけ多く使う（2 つ使える並びがあるなら、2 つ目が使えなくなる手は指せない）
 * - 1 つしか使えないなら、大きい方の目を使う（大きい目で動かせるとき）
 */
export function legalMoves(state: BackgammonState): { from: number | typeof BAR; die: number }[] {
  if (state.status !== "PLAYING" || state.phase !== "MOVE") return [];
  const side = state.turn;
  const dice = state.remaining;
  const candidates: { from: number | typeof BAR; die: number; depth: number }[] = [];
  for (const die of new Set(dice)) {
    for (const from of singleMoves(state, side, die)) {
      const next = cloneBoard(state);
      applyMove(next, side, from, die);
      candidates.push({ from, die, depth: 1 + maxDepth(next, side, removeDie(dice, die)) });
    }
  }
  if (candidates.length === 0) return [];
  const best = Math.max(...candidates.map((c) => c.depth));
  let moves = candidates.filter((c) => c.depth === best);
  if (best === 1 && dice.length === 2 && dice[0] !== dice[1]) {
    const high = Math.max(...dice);
    if (moves.some((m) => m.die === high)) moves = moves.filter((m) => m.die === high);
  }
  return moves.map(({ from, die }) => ({ from, die }));
}

/** side の home の 6 ポイントすべてに 2 個以上置いている（ふさいでいる） */
function homeClosed(state: BackgammonState, side: Side): boolean {
  return homeRange(side).every((i) => countAt(state.points, i, side) >= 2);
}

/**
 * どちらも二度と動かせない（両者がバーに駒を持ち、互いのホームがふさがっている）。
 * どちらの手番でも振り続けるだけになるので引き分けで終える
 */
function isDeadlocked(state: BackgammonState): boolean {
  return (
    state.bar[WHITE] > 0 &&
    state.bar[BLACK] > 0 &&
    homeClosed(state, WHITE) &&
    homeClosed(state, BLACK)
  );
}

/** いま行動する側（ダブルの返事を待っている間は申し込まれた側） */
export function actingSide(state: BackgammonState): Side {
  return state.phase === "DOUBLE" ? (-state.turn as Side) : state.turn;
}

/** 席の ID から側を引く（着席していなければ null。誰も着席していなければ行動する側） */
export function sideOf(state: BackgammonState, playerId?: string): Side | null {
  const players = state.players ?? {};
  if (playerId !== undefined && players[WHITE] === playerId) return WHITE;
  if (playerId !== undefined && players[BLACK] === playerId) return BLACK;
  if (players[WHITE] == null && players[BLACK] == null) return actingSide(state);
  return null;
}

/** side がいまダブルを申し込める（振る前で、キューブが真ん中か自分の持ち物で、最大値でない） */
export function canDouble(state: BackgammonState, side: Side): boolean {
  return (
    state.cubeEnabled &&
    state.status === "PLAYING" &&
    state.phase === "ROLL" &&
    state.turn === side &&
    (state.cube.owner === null || state.cube.owner === side) &&
    state.cube.value < MAX_CUBE
  );
}

function setActive(state: BackgammonState): void {
  const id = state.players?.[actingSide(state)];
  state.activePlayers = state.status === "PLAYING" && id ? [id] : [];
}

function rollDie(rng: IGameRNG): number {
  return rng.nextInt(1, 6);
}

/** 手番を相手に渡して ROLL 待ちにする */
function passTurn(state: BackgammonState): void {
  state.turn = -state.turn as Side;
  state.phase = "ROLL";
  state.remaining = [];
  if (isDeadlocked(state)) {
    state.status = "FINISHED";
    state.score = 0;
    state.message = "Both sides are shut out. Draw.";
  }
  setActive(state);
}

/** 振った目で動かせなければ手番を渡す */
function beginMoves(state: BackgammonState): void {
  state.phase = "MOVE";
  if (legalMoves(state).length === 0) {
    state.blocked = state.turn;
    state.message = `${sideName(state.turn)} cannot move`;
    passTurn(state);
  } else {
    setActive(state);
  }
}

function sideName(side: Side): string {
  return side === WHITE ? "White" : "Black";
}

/** 勝った側と負けた側の駒の位置から、シングル / ギャモン / バックギャモンを決める */
function winTypeOf(state: BackgammonState, winner: Side): WinType {
  const loser = -winner as Side;
  if (state.off[loser] > 0) return "single";
  if (state.bar[loser] > 0) return "backgammon";
  const inWinnersHome = homeRange(winner).some((i) => countAt(state.points, i, loser) > 0);
  return inWinnersHome ? "backgammon" : "gammon";
}

export const WIN_POINTS: Record<WinType, number> = { single: 1, gammon: 2, backgammon: 3 };

/** winner の勝ちで終える（得点はキューブの値 × 勝ち方） */
function finish(state: BackgammonState, winner: Side, winType: WinType): void {
  state.winner = winner;
  state.winType = winType;
  state.score = state.cube.value * WIN_POINTS[winType];
  state.status = "FINISHED";
  state.remaining = [];
  state.activePlayers = [];
}

export const BackgammonRuleset: GameRuleset<BackgammonState, BackgammonAction, BackgammonOptions> =
  {
    getInitialState: (options?: BackgammonOptions): BackgammonState => ({
      status: "WAITING",
      points: initialPoints(),
      bar: { 1: 0, "-1": 0 },
      off: { 1: 0, "-1": 0 },
      turn: WHITE,
      phase: "ROLL",
      dice: [],
      remaining: [],
      diceBy: null,
      cubeEnabled: options?.doublingCube ?? true,
      cube: { value: 1, owner: null },
      players: { 1: null, "-1": null },
      activePlayers: [],
      message: "",
    }),

    // START はサーバーが部屋がそろったときに送る（クライアントからは受け付けない）
    actionSchema: z.discriminatedUnion("type", [
      z.object({ type: z.literal("ROLL") }),
      z.object({
        type: z.literal("MOVE"),
        from: z.union([z.number().int().min(0).max(23), z.literal(BAR)]),
        die: z.number().int().min(1).max(6),
      }),
      z.object({ type: z.literal("DOUBLE") }),
      z.object({ type: z.literal("TAKE") }),
      z.object({ type: z.literal("DROP") }),
      z.object({ type: z.literal("RESIGN") }),
    ]),

    isValidAction: (state, action) => {
      if (action.type === "START") {
        return (
          state.status === "WAITING" &&
          state.players?.[WHITE] != null &&
          state.players?.[BLACK] != null
        );
      }
      if (state.status !== "PLAYING") return false;
      const side = sideOf(state, action.playerId);
      if (side === null) return false;
      if (action.type === "RESIGN") return true;
      if (action.type === "TAKE" || action.type === "DROP") {
        return state.phase === "DOUBLE" && side === actingSide(state);
      }
      if (action.type === "DOUBLE") return canDouble(state, side);
      if (side !== state.turn) return false;
      if (action.type === "ROLL") return state.phase === "ROLL";
      if (action.type === "MOVE") {
        return legalMoves(state).some((m) => m.from === action.from && m.die === action.die);
      }
      return false;
    },

    reduce: (state, action, rng) => {
      const next = structuredClone(state) as BackgammonState;

      if (action.type === "START") {
        // 振り分け: 互いに 1 個ずつ振り、大きい方が先手。同じ目なら振り直す
        const r = requireRng(rng, "backgammon");
        let white = rollDie(r);
        let black = rollDie(r);
        while (white === black) {
          white = rollDie(r);
          black = rollDie(r);
        }
        next.status = "PLAYING";
        next.openingRoll = { 1: white, "-1": black };
        next.turn = white > black ? WHITE : BLACK;
        next.dice = [white, black];
        next.remaining = [white, black];
        next.diceBy = next.turn;
        next.message = `${sideName(next.turn)} goes first`;
        beginMoves(next);
        return next;
      }

      if (action.type === "RESIGN") {
        const side = sideOf(state, action.playerId) ?? state.turn;
        next.resignedBy = side;
        next.message = `${sideName(side)} resigned`;
        finish(next, -side as Side, "single");
        return next;
      }

      if (action.type === "DOUBLE") {
        next.phase = "DOUBLE";
        next.openingRoll = undefined;
        next.blocked = undefined;
        next.message = `${sideName(next.turn)} doubles`;
        setActive(next);
        return next;
      }

      if (action.type === "TAKE") {
        // 申し込まれた側が受ける: キューブは倍になり、受けた側の持ち物になる（次にダブルできるのはその側だけ）
        next.cube = { value: next.cube.value * 2, owner: -next.turn as Side };
        next.phase = "ROLL";
        next.message = `${sideName(-next.turn as Side)} takes`;
        setActive(next);
        return next;
      }

      if (action.type === "DROP") {
        // 断ると、倍にする前のキューブの値で負け
        next.droppedBy = -next.turn as Side;
        next.message = `${sideName(-next.turn as Side)} drops`;
        finish(next, next.turn, "single");
        return next;
      }

      if (action.type === "ROLL") {
        const r = requireRng(rng, "backgammon");
        const a = rollDie(r);
        const b = rollDie(r);
        next.dice = a === b ? [a, a, a, a] : [a, b];
        next.remaining = next.dice.slice();
        next.diceBy = next.turn;
        next.openingRoll = undefined;
        next.blocked = undefined;
        next.message = "";
        beginMoves(next);
        return next;
      }

      if (action.type === "MOVE") {
        const side = next.turn;
        applyMove(next, side, action.from, action.die);
        next.remaining = removeDie(next.remaining, action.die);
        next.message = "";
        if (next.off[side] === CHECKERS) {
          finish(next, side, winTypeOf(next, side));
          return next;
        }
        if (next.remaining.length === 0 || legalMoves(next).length === 0) passTurn(next);
        else setActive(next);
        return next;
      }

      return next;
    },

    checkWinCondition: (state) => {
      if (state.status !== "FINISHED") return { isFinished: false };
      if (state.winner === undefined) {
        return { isFinished: true, winnerIds: [], message: state.message || "Draw" };
      }
      const id = state.players?.[state.winner];
      const type = state.winType ?? "single";
      const how = state.resignedBy
        ? " by resignation"
        : state.droppedBy
          ? " (double dropped)"
          : type === "single"
            ? ""
            : ` (${type})`;
      const score = state.score ?? WIN_POINTS[type];
      return {
        isFinished: true,
        winnerIds: id ? [id] : [],
        message: `${sideName(state.winner)} wins${how}! ${score} point${score > 1 ? "s" : ""}`,
      };
    },

    // 拒否の理由: キューブ・目に無い数・バーの駒が先・ふさがったポイント・ベアオフの条件・目を使い切る制約
    explainInvalidAction: (state, action) => {
      if (state.status !== "PLAYING") return undefined;
      if (action.type === "DOUBLE") {
        if (!state.cubeEnabled) return { code: "CUBE_DISABLED" };
        if (sideOf(state, action.playerId) !== state.turn) return undefined;
        if (state.phase !== "ROLL") return { code: "DOUBLE_BEFORE_ROLL" };
        if (state.cube.owner !== null && state.cube.owner !== state.turn) {
          return { code: "CUBE_NOT_YOURS" };
        }
        if (state.cube.value >= MAX_CUBE) return { code: "CUBE_MAX" };
        return undefined;
      }
      if (state.phase === "DOUBLE") return undefined;
      if (sideOf(state, action.playerId) !== state.turn) return undefined;
      if (action.type === "ROLL" && state.phase === "MOVE") return { code: "ALREADY_ROLLED" };
      if (action.type !== "MOVE") return undefined;
      if (state.phase === "ROLL") return { code: "ROLL_FIRST" };
      const side = state.turn;
      if (!state.remaining.includes(action.die)) return { code: "NO_SUCH_DIE" };
      if (state.bar[side] > 0 && action.from !== BAR) return { code: "BAR_FIRST" };
      if (action.from !== BAR && countAt(state.points, action.from, side) === 0) {
        return { code: "NOT_YOUR_CHECKER" };
      }
      if (destinationOf(state, side, action.from, action.die) === null) {
        if (action.from !== BAR) {
          const to = action.from - side * action.die;
          if (to < 0 || to > 23) return { code: "CANNOT_BEAR_OFF" };
        }
        return { code: "BLOCKED" };
      }
      return { code: "MUST_USE_DICE" };
    },

    getLegalActions: (state, playerId) => {
      if (state.status !== "PLAYING") return [];
      const side = sideOf(state, playerId);
      if (side === null || side !== actingSide(state)) return [];
      if (state.phase === "DOUBLE") {
        return [
          { type: "TAKE", playerId },
          { type: "DROP", playerId },
        ];
      }
      if (state.phase === "ROLL") {
        const roll: BackgammonAction[] = [{ type: "ROLL", playerId }];
        return canDouble(state, side) ? [...roll, { type: "DOUBLE", playerId }] : roll;
      }
      return legalMoves(state).map(({ from, die }) => ({ type: "MOVE", from, die, playerId }));
    },
  };
