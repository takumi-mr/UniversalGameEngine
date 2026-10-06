// extensions/tsume-shogi/rules/TsumeShogiRuleset.ts
//
// 詰将棋のルール。攻め方（先手）を指して、決められた手数以内に玉方（後手）の玉を詰ませたらクリアの 1 人用パズル。
// 盤と指し手は board.ts、詰みの探索は solver.ts。ルールは問題集（TsumeCatalog）を受け取って動くだけで、
// 難易度や問題の中身は puzzles/ にある。
//
// 詰将棋の約束:
// - 攻め方は毎手王手をかける（王手でない手は指せない）。打ち歩詰めなど将棋の反則も指せない。
// - 玉方の持ち駒は、盤と攻め方の持ち駒に無い残りの駒全部。玉方はいちばん長く逃げられる手を指す（ルールが自動で指す）。
//
// 流れ: 部屋に入ったら問題を選ぶ（SELECT_STAGE）→ 攻め方の手を指す（MOVE / DROP。玉方の応手もこの 1 手で進む）・
// 1 手戻す（UNDO）・やり直す（RESET）・ヒント（HINT）→ 詰んだらクリア。手数を使い切る・王手が無くなると失敗で、戻してやり直す。
// ヒントを使わずに解くと ★3。部屋は終わらず、続けて次を選べる。作意（正解の手順）は Secret にして、誰にも配らない。
import { z } from "zod";
import {
  createSecret,
  requireRng,
  type BaseGameAction,
  type BaseGameState,
  type GameResult,
  type GameRuleset,
  type IGameRNG,
  type Secret,
} from "@engine/sdk";
import {
  FU,
  HI,
  applyMove,
  checkingMoves,
  isDropPawnMate,
  legalMoves,
  remainingPieces,
  sameMove,
  type Hand,
  type Move,
  type Position,
} from "@engine/ext-tsume-shogi/rules/board";
import {
  formatSfen,
  formatUsiMove,
  mirrorBoard,
  mirrorMove,
  parseSfen,
  parseUsiMove,
} from "@engine/ext-tsume-shogi/rules/notation";
import { MateSolver } from "@engine/ext-tsume-shogi/rules/solver";
import {
  RANDOM_PREFIX,
  randomStageId,
  type TsumeCatalog,
  type TsumeStageDef,
} from "@engine/ext-tsume-shogi/rules/catalog";

/**
 * 対局中に読む局面の数の上限（サーバーの 1 手の処理を長引かせないため）。作意から外れた後の玉方の応手とヒントにだけ使う。
 * 問題は余詰が無いので、作意から外れた局面はもともと手数内に詰まず、読み切れなくても困らない
 */
const SEARCH_BUDGET = 20_000;

/** 遊んでいる問題 */
export interface TsumeStage {
  /** 用意した問題の id、またはおまかせの `random:<難易度>` */
  id: string;
  tier: string;
  /** 詰むまでの手数（攻め方・玉方の両方を数える） */
  moves: number;
  /** はじめの局面（盤と攻め方の持ち駒の SFEN）。おまかせで左右を入れ替えたときは入れ替えた後の局面 */
  sfen: string;
}

/** ヒント: 次に指す手（USI）、または「1 手戻そう」 */
export type TsumeHint = { move: string } | { undo: true };

/** 詰ませられなかった理由: 手数を使い切った / 王手できる手が無い */
export type TsumeFailure = "OUT_OF_MOVES" | "NO_CHECK";

export interface TsumeState extends BaseGameState {
  /** まだ選んでいなければ null */
  stage: TsumeStage | null;
  /** 今の盤（board.ts の表し方） */
  board: number[];
  /** 持ち駒。1 が攻め方、-1 が玉方（残り全部） */
  hands: { 1: Hand; "-1": Hand };
  /** はじめからの指し手（USI）。攻め方・玉方が交互に並ぶ */
  record: string[];
  solved: boolean;
  /** 詰ませられなくなったら、その理由（戻せば続けられる） */
  failed: TsumeFailure | null;
  /** 解いたときの星（1〜3） */
  stars: number;
  /** この問題で使ったヒントの回数 */
  hintsUsed: number;
  /** 直前に頼んだヒント（指したら消える） */
  hint: TsumeHint | null;
  /** 作意（USI。玉方の応手も含む）。ヒントの手がかりで、誰にも見せない */
  solution: Secret<string[]> | null;
  /** この部屋で解いた、用意した問題 → いちばん良い星 */
  cleared: Record<string, number>;
}

export type TsumeAction =
  | (BaseGameAction & { type: "SELECT_STAGE"; stageId: string })
  | (BaseGameAction & { type: "MOVE"; from: number; to: number; promote?: boolean })
  | (BaseGameAction & { type: "DROP"; piece: number; to: number })
  /** 攻め方の直前の手と、それへの玉方の応手を戻す */
  | (BaseGameAction & { type: "UNDO" })
  | (BaseGameAction & { type: "RESET" })
  | (BaseGameAction & { type: "HINT" });

export interface TsumeOptions {
  /** 最初から遊ぶ問題（ヘルプの図解など。省略すると部屋に入ってから選ぶ） */
  stageId?: string;
}

const square = z.number().int().min(0).max(80);

export const TsumeActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SELECT_STAGE"), stageId: z.string().min(1).max(64) }),
  z.object({ type: z.literal("MOVE"), from: square, to: square, promote: z.boolean().optional() }),
  // 打てるのは成っていない駒（玉を除く）
  z.object({ type: z.literal("DROP"), piece: z.number().int().min(FU).max(HI), to: square }),
  z.object({ type: z.literal("UNDO") }),
  z.object({ type: z.literal("RESET") }),
  z.object({ type: z.literal("HINT") }),
]);

/** 星: ヒントなしで 3、1 回で 2、それより多いと 1 */
export const starsFor = (hintsUsed: number) => (hintsUsed === 0 ? 3 : hintsUsed === 1 ? 2 : 1);

/** 攻め方が指せる手の数（3 手詰なら 2） */
export const attackerMoves = (moves: number) => (moves + 1) / 2;

/** はじめの局面（攻め方の手番。玉方の持ち駒は残り全部） */
export function initialPosition(sfen: string): Position {
  const { board, hand } = parseSfen(sfen);
  return { board, hands: { 1: hand, "-1": remainingPieces(board, hand) }, turn: 1 };
}

/** はじめの局面から record を指した局面 */
export function replay(sfen: string, record: readonly string[]): Position {
  let pos = initialPosition(sfen);
  for (const usi of record) pos = applyMove(pos, parseUsiMove(usi)!);
  return pos;
}

/** 盤上の駒を動かす手 / 打つ手（アクション）を指し手にする */
export const moveOf = (action: TsumeAction): Move | undefined =>
  action.type === "MOVE"
    ? { from: action.from, to: action.to, promote: !!action.promote }
    : action.type === "DROP"
      ? { piece: action.piece, to: action.to }
      : undefined;

/** 指し手をアクションにする */
export const actionOf = (move: Move): TsumeAction =>
  move.from === undefined
    ? { type: "DROP", piece: move.piece!, to: move.to }
    : { type: "MOVE", from: move.from, to: move.to, promote: !!move.promote };

/** 問題集を受け取って詰将棋のルールを作る */
export function createTsumeShogiRuleset(
  catalog: TsumeCatalog,
): GameRuleset<TsumeState, TsumeAction, TsumeOptions> {
  const defs = new Map(catalog.stages.map((s) => [s.id, s]));
  const tiers = new Map(catalog.tiers.map((t) => [t.id, t]));

  const isKnownStage = (id: string) =>
    id.startsWith(RANDOM_PREFIX)
      ? catalog.stages.some((s) => s.tier === id.slice(RANDOM_PREFIX.length))
      : defs.has(id);

  /** id から問題と作意を作る。おまかせはその難易度の問題を rng で選び、半分の確率で左右を入れ替える */
  function loadStage(
    id: string,
    rng: IGameRNG | undefined,
  ): { stage: TsumeStage; solution: string[] } | undefined {
    let def: TsumeStageDef | undefined;
    let mirrored = false;
    if (id.startsWith(RANDOM_PREFIX)) {
      const pool = catalog.stages.filter((s) => s.tier === id.slice(RANDOM_PREFIX.length));
      if (pool.length === 0) return undefined;
      const random = requireRng(rng, "TsumeShogi");
      def = pool[random.nextInt(0, pool.length - 1)];
      mirrored = random.nextFloat() < 0.5;
    } else {
      def = defs.get(id);
    }
    const tier = def && tiers.get(def.tier);
    if (!def || !tier) return undefined;
    let { sfen, solution } = def;
    if (mirrored) {
      const { board, hand } = parseSfen(sfen);
      sfen = formatSfen(mirrorBoard(board), hand);
      solution = solution.map((usi) => formatUsiMove(mirrorMove(parseUsiMove(usi)!)));
    }
    return { stage: { id, tier: tier.id, moves: tier.moves, sfen }, solution };
  }

  /** record を指した局面にする（ヒント・失敗は消す） */
  function at(state: TsumeState, stage: TsumeStage, record: string[]): TsumeState {
    const pos = replay(stage.sfen, record);
    return { ...state, board: pos.board, hands: pos.hands, record, failed: null, hint: null };
  }

  function begin(state: TsumeState, stage: TsumeStage, solution: string[]): TsumeState {
    return {
      ...at({ ...state, stage }, stage, []),
      solved: false,
      stars: 0,
      hintsUsed: 0,
      solution: createSecret(solution, [], null),
    };
  }

  const positionOf = (state: TsumeState): Position => ({
    board: state.board,
    hands: state.hands,
    turn: 1,
  });

  /** 攻め方が残りに指せる手の数 */
  const movesLeft = (state: TsumeState) =>
    state.stage ? attackerMoves(state.stage.moves) - Math.ceil(state.record.length / 2) : 0;

  const playable = (state: TsumeState) => !!state.stage && !state.solved && !state.failed;

  /** 今の指し手の列が作意の途中なら、作意の続き */
  function solutionNext(state: TsumeState): string | undefined {
    const solution = state.solution?.value;
    if (!solution || state.record.some((m, i) => solution[i] !== m)) return undefined;
    return solution[state.record.length];
  }

  /** 攻め方の手（王手）を指し、玉方の応手まで進める */
  function play(state: TsumeState, move: Move): TsumeState {
    const stage = state.stage!;
    const usi = formatUsiMove(move);
    const onSolution = solutionNext(state) === usi;
    const left = movesLeft(state) - 1;
    const afterAttack = applyMove(positionOf(state), move);
    const record = [...state.record, usi];

    if (legalMoves(afterAttack).length === 0) {
      // 詰み
      const stars = starsFor(state.hintsUsed);
      const best = Math.max(stars, state.cleared[stage.id] ?? 0);
      return {
        ...state,
        board: afterAttack.board,
        hands: afterAttack.hands,
        record,
        solved: true,
        stars,
        hint: null,
        cleared: defs.has(stage.id) ? { ...state.cleared, [stage.id]: best } : state.cleared,
      };
    }
    // 玉方の応手: 作意の途中なら作意どおり、そうでなければいちばん長く逃げられる手
    const scripted = onSolution ? state.solution!.value[record.length] : undefined;
    const reply = scripted
      ? parseUsiMove(scripted)!
      : new MateSolver(SEARCH_BUDGET).bestDefense(afterAttack, left)!.move;
    const afterReply = applyMove(afterAttack, reply);
    record.push(formatUsiMove(reply));
    const failed: TsumeFailure | null =
      left <= 0 ? "OUT_OF_MOVES" : checkingMoves(afterReply).length === 0 ? "NO_CHECK" : null;
    return {
      ...state,
      board: afterReply.board,
      hands: afterReply.hands,
      record,
      failed,
      hint: null,
    };
  }

  /** ヒント: 作意の途中なら作意の次の手、外れていても詰ませられるなら最短の手、詰ませられなければ戻す */
  function hintFor(state: TsumeState): TsumeHint {
    if (state.failed) return { undo: true };
    const next = solutionNext(state);
    if (next) return { move: next };
    const found = new MateSolver(SEARCH_BUDGET).bestAttack(positionOf(state), movesLeft(state));
    return found ? { move: formatUsiMove(found.move) } : { undo: true };
  }

  const isCheck = (state: TsumeState, move: Move) =>
    checkingMoves(positionOf(state)).some((m) => sameMove(m, move));

  function isValidAction(state: TsumeState, action: TsumeAction): boolean {
    if (state.status !== "PLAYING") return false;
    switch (action.type) {
      case "SELECT_STAGE":
        return isKnownStage(action.stageId);
      case "MOVE":
      case "DROP":
        return playable(state) && isCheck(state, moveOf(action)!);
      case "UNDO":
        return !!state.stage && !state.solved && state.record.length > 0;
      case "RESET":
        return !!state.stage && state.record.length > 0;
      case "HINT":
        return !!state.stage && !state.solved;
      default:
        return false;
    }
  }

  return {
    getInitialState(options, rng) {
      const base: TsumeState = {
        status: "WAITING",
        players: { "1": null },
        activePlayers: [],
        stage: null,
        board: [],
        hands: { 1: [], "-1": [] },
        record: [],
        solved: false,
        failed: null,
        stars: 0,
        hintsUsed: 0,
        hint: null,
        solution: null,
        cleared: {},
      };
      const loaded = options?.stageId ? loadStage(options.stageId, rng) : undefined;
      return loaded ? begin(base, loaded.stage, loaded.solution) : base;
    },

    actionSchema: TsumeActionSchema,

    isValidAction,

    explainInvalidAction(state, action) {
      if (state.status !== "PLAYING") return undefined;
      if (action.type === "SELECT_STAGE") {
        return isKnownStage(action.stageId) ? undefined : { code: "UNKNOWN_STAGE" };
      }
      if (!state.stage) return { code: "NO_STAGE" };
      if (state.solved) return { code: "ALREADY_SOLVED" };
      const move = moveOf(action);
      if (!move) return undefined;
      if (state.failed) return { code: "FAILED" };
      if (isCheck(state, move)) return undefined;
      const pos = positionOf(state);
      if (legalMoves(pos).some((m) => sameMove(m, move))) return { code: "NOT_CHECK" };
      // 打ち歩詰め: 持っている歩を空きマスに打って詰む形
      if (
        move.piece === FU &&
        pos.hands[1][FU] &&
        pos.board[move.to] === 0 &&
        isDropPawnMate(pos, move)
      ) {
        return { code: "UCHIFUZUME" };
      }
      return { code: "ILLEGAL_MOVE" };
    },

    reduce(state, action, rng) {
      switch (action.type) {
        case "SELECT_STAGE": {
          const loaded = loadStage(action.stageId, rng);
          return loaded ? begin(state, loaded.stage, loaded.solution) : state;
        }
        case "MOVE":
        case "DROP":
          return state.stage ? play(state, moveOf(action)!) : state;
        case "UNDO": {
          if (!state.stage) return state;
          // 攻め方の手から戻す（詰んでいないので、記録は攻め方・玉方の組で終わっている）
          const keep = state.record.length - (state.record.length % 2 === 0 ? 2 : 1);
          return at(state, state.stage, state.record.slice(0, Math.max(0, keep)));
        }
        case "RESET":
          return state.stage ? { ...at(state, state.stage, []), solved: false, stars: 0 } : state;
        case "HINT":
          return state.stage
            ? { ...state, hintsUsed: state.hintsUsed + 1, hint: hintFor(state) }
            : state;
        default:
          return state;
      }
    },

    // 1 人で次々に問題を解く部屋なので、解いても部屋は終わらない
    checkWinCondition(): GameResult {
      return { isFinished: false };
    },

    getLegalActions(state, playerId) {
      if (state.status !== "PLAYING") return [];
      const actions: TsumeAction[] = [
        ...catalog.stages.map((s) => ({ type: "SELECT_STAGE" as const, stageId: s.id, playerId })),
        ...catalog.tiers
          .filter((t) => isKnownStage(randomStageId(t.id)))
          .map((t) => ({ type: "SELECT_STAGE" as const, stageId: randomStageId(t.id), playerId })),
      ];
      if (playable(state)) {
        for (const move of checkingMoves(positionOf(state))) {
          actions.push({ ...actionOf(move), playerId });
        }
      }
      for (const type of ["UNDO", "RESET", "HINT"] as const) {
        const action: TsumeAction = { type, playerId };
        if (isValidAction(state, action)) actions.push(action);
      }
      return actions;
    },
  };
}
