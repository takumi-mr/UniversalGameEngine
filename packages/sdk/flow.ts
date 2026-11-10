// packages/sdk/flow.ts
//
// ターン・フェーズを宣言的に書くためのヘルパー（boardgame.io の turn / phases に相当）。
// `defineFlowRuleset(config)` は普通の `GameRuleset` を返すだけで、エンジンは何も変わらない。
// 手番の管理（activePlayers・手番の順番・フェーズの切り替え）をヘルパーが受け持ち、
// ゲーム作者は「その手が合法か（isValid）」と「手を指したら状態がどう変わるか（apply）」だけを書く。
//
//   - 状態の `flow`（FlowContext）にフェーズ・手番の数・今の手番のプレイヤーなどが入る（全員に見える）
//   - 開始はエンジンの組み込み START。ヘルパーが START を受け付け、最初のフェーズ・手番を始める
//   - 手番の終わり: maxMoves に達した / turn.endIf が true / 手の中で ctx.events.endTurn()
//   - フェーズの終わり: phase.endIf が true / 手の中で ctx.events.endPhase() / setPhase(name) /
//     手番の順番（order.next）が undefined を返した / 全員が skip された
//   - 勝敗判定は従来どおり checkWinCondition。決着した手の後は手番を進めない（activePlayers は空）
// すべて純粋関数（reduce の中で events を呼んでも、その呼び出しの中だけの記録になる）。
import type {
  ActionRejection,
  BaseGameAction,
  BaseGameState,
  GameResult,
  GameRuleset,
  ScoreRange,
} from "@engine/sdk/GameRules";
import type { IGameRNG } from "@engine/sdk/IGameRNG";

/** ヘルパーが状態に持つ手番の情報（`state.flow`） */
export interface FlowContext {
  /** 今のフェーズの名前 */
  phase: string;
  /** 何番目の手番か（1 始まり。開始前は 0） */
  turn: number;
  /** 手番の順番（playerId）。開始時に決まる */
  playOrder: string[];
  /** 今の手番のプレイヤーの playOrder 上の位置 */
  playOrderPos: number;
  /** 今の手番のプレイヤー（同時手番でも順番の上の「手番の人」）。開始前は null */
  currentPlayer: string | null;
  /** この手番で指した手の数（同時手番ではプレイヤーごと） */
  numMoves: Record<string, number>;
}

/** ヘルパーで書くゲームの状態。`flow` はヘルパーが持つ */
export interface FlowState extends BaseGameState {
  flow: FlowContext;
}

/** setup が返す状態（`flow` はヘルパーが足す） */
export type FlowSetupState<TState extends FlowState> = Omit<TState, "flow">;

/** 手（とフック）に渡す文脈 */
export interface FlowEvents {
  /**
   * この手で手番を終える。同時手番（active: "all" / "others"）では、指したプレイヤーだけが指し終える
   * （全員が指し終えると手番が終わる）
   */
  endTurn(): void;
  /** この手でフェーズを終える（次のフェーズは phase.next） */
  endPhase(): void;
  /** この手でフェーズを終え、name のフェーズに移る */
  setPhase(name: string): void;
}

export interface MoveContext {
  /** 手を指したプレイヤー */
  playerId: string;
  /** 指す前の手番の情報 */
  flow: Readonly<FlowContext>;
  /** エンジンが渡す乱数（requireRng で受け取る） */
  rng?: IGameRNG;
  events: FlowEvents;
}

/** フック（onBegin / onEnd / onStart）に渡す文脈 */
export interface HookContext {
  flow: Readonly<FlowContext>;
  rng?: IGameRNG;
}

/** 判定（endIf / isValid）に渡す文脈 */
export interface CheckContext {
  playerId?: string;
  flow: Readonly<FlowContext>;
}

/** 1 種類の手の定義 */
export interface MoveConfig<TState extends FlowState, A extends BaseGameAction> {
  /**
   * 合法か。フェーズ・手番の確認はヘルパーが済ませてあるので、盤面の条件だけを書く。省略すると常に合法
   */
  isValid?: (state: TState, action: A, ctx: CheckContext) => boolean;
  /** 手を適用した状態を返す（純粋関数。state は凍結されていることがある） */
  apply: (state: TState, action: A, ctx: MoveContext) => TState;
  /**
   * 合法手の候補（getLegalActions 用。isValid と手番の確認で絞られる）。
   * 省略すると AI・ヒントの候補に入らない（投了のように AI に選ばせない手）
   */
  enumerate?: (state: TState, playerId: string) => A[];
  /** 手番でなくても指せる（投了など）。手番の手数には数えない。既定 false */
  anytime?: boolean;
}

/** 手の種類（action.type）ごとの定義 */
export type FlowMoves<TState extends FlowState, TAction extends BaseGameAction> = {
  [K in TAction["type"]]?: MoveConfig<TState, Extract<TAction, { type: K }>>;
};

/** 手番の順番。位置は playOrder の index */
export interface TurnOrder<TState extends FlowState> {
  /** フェーズが始まったときの最初の手番の位置 */
  first: (state: TState, flow: Readonly<FlowContext>) => number;
  /** 次の手番の位置。undefined を返すとフェーズを終える */
  next: (state: TState, flow: Readonly<FlowContext>) => number | undefined;
}

/** よく使う手番の順番（boardgame.io の TurnOrder と同じ意味） */
export const TurnOrder = {
  /** 席順に回る。フェーズが変わっても続きから（最初のフェーズは先頭から） */
  DEFAULT: {
    first: (_state: FlowState, flow: Readonly<FlowContext>) =>
      flow.turn === 0 ? flow.playOrderPos : (flow.playOrderPos + 1) % flow.playOrder.length,
    next: (_state: FlowState, flow: Readonly<FlowContext>) =>
      (flow.playOrderPos + 1) % flow.playOrder.length,
  },
  /** 席順に回る。フェーズが変わるたびに先頭から */
  RESET: {
    first: () => 0,
    next: (_state: FlowState, flow: Readonly<FlowContext>) =>
      (flow.playOrderPos + 1) % flow.playOrder.length,
  },
  /** 先頭から全員が 1 回ずつ手番を持ち、一巡したらフェーズを終える */
  ONCE: {
    first: () => 0,
    next: (_state: FlowState, flow: Readonly<FlowContext>) =>
      flow.playOrderPos + 1 < flow.playOrder.length ? flow.playOrderPos + 1 : undefined,
  },
} satisfies Record<string, TurnOrder<FlowState>>;

/** 手番の設定 */
export interface TurnConfig<TState extends FlowState> {
  /** 手番の順番。既定 TurnOrder.DEFAULT */
  order?: TurnOrder<TState>;
  /**
   * 手番に指せる人。
   * - "current"（既定）: 手番のプレイヤーだけ
   * - "all"    : 全員が同時に指す（全員が指し終えると手番が終わる）
   * - "others" : 手番のプレイヤー以外の全員が同時に指す
   */
  active?: "current" | "all" | "others";
  /**
   * 1 手番に指せる手の数。達すると自動で手番を終える（同時手番ではプレイヤーごと）。
   * 省略すると制限なし（ctx.events.endTurn() か endIf で終える）。同時手番の既定は 1
   */
  maxMoves?: number;
  /** 手を指すたびに確かめ、true なら手番を終える */
  endIf?: (state: TState, ctx: CheckContext) => boolean;
  /** 手番が始まったとき（手札を引くなど） */
  onBegin?: (state: TState, ctx: HookContext) => TState;
  /** 手番が終わったとき */
  onEnd?: (state: TState, ctx: HookContext) => TState;
  /**
   * この手番を飛ばすか（指せる手が無いプレイヤーのパスなど）。手番が始まる前に確かめる。
   * 全員が飛ばされるとフェーズを終える
   */
  skip?: (state: TState, playerId: string) => boolean;
}

/** フェーズの設定 */
export interface PhaseConfig<TState extends FlowState, TAction extends BaseGameAction> {
  /** このフェーズで指せる手（全フェーズ共通の moves に足す。同じ type ならこちらが優先） */
  moves?: FlowMoves<TState, TAction>;
  /** このフェーズの手番の設定（全体の turn を項目ごとに上書き） */
  turn?: TurnConfig<TState>;
  /**
   * 次のフェーズ。関数なら終わるときの状態から決める。
   * 無い（undefined）ときは同じフェーズを始め直す
   */
  next?: string | ((state: TState) => string | undefined);
  /** 手を指すたび（とフェーズが始まったとき）に確かめ、true ならフェーズを終える */
  endIf?: (state: TState, ctx: CheckContext) => boolean;
  /** フェーズが始まったとき */
  onBegin?: (state: TState, ctx: HookContext) => TState;
  /** フェーズが終わったとき */
  onEnd?: (state: TState, ctx: HookContext) => TState;
}

export interface FlowRulesetConfig<
  TState extends FlowState,
  TAction extends BaseGameAction,
  TOptions = Record<string, unknown>,
> {
  /** 初期状態（`flow` を除く）。status は "WAITING"、players は空席（null）で作る */
  setup: (options: TOptions | undefined, rng?: IGameRNG) => FlowSetupState<TState>;
  /**
   * 開始に必要な人数。着席がこれ以上そろうと START を受け付ける。既定は全席（state.players の数）
   */
  minPlayers?: number;
  /** 手番の順番に並べた playerId。既定は state.players のキー順の着席者 */
  playOrder?: (state: TState) => string[];
  /**
   * 開始時（最初のフェーズが始まる前）に呼ぶ（手札を配るなど）。この時点で status は "PLAYING"、
   * state.flow.playOrder（手番の順番の playerId）は決まっていて、minPlayers（既定は全席）以上が着席している
   */
  onStart?: (state: TState, ctx: HookContext) => TState;
  /** 全フェーズで指せる手 */
  moves?: FlowMoves<TState, TAction>;
  /** 全フェーズ共通の手番の設定 */
  turn?: TurnConfig<TState>;
  /** フェーズ。省略すると "main" の 1 つだけ（moves と turn だけで書ける） */
  phases?: Record<string, PhaseConfig<TState, TAction>>;
  /** 最初のフェーズ。省略すると phases の先頭（phases も無ければ "main"） */
  startPhase?: string;
  /**
   * 勝敗判定（GameRuleset と同じ）。手を指すたびに呼び、決着したらヘルパーは手番を進めず activePlayers を空にする。
   * status を "FINISHED" にして message を入れるのはエンジンなので、applyWinResult は書かなくてよい
   */
  checkWinCondition: (state: TState) => GameResult;

  // --- 以下は GameRuleset にそのまま渡す ---
  actionSchema?: GameRuleset<TState, TAction, TOptions>["actionSchema"];
  usesRng?: boolean;
  /** 結果の利得（checkWinCondition が返す scores）の取りうる範囲。scores を返すなら必須（GameRuleset.scoreRange と同じ） */
  scoreRange?: ScoreRange;
  /**
   * 決着したときに状態を整える（点数の精算など）。省くと、エンジンが status を "FINISHED" に、
   * message を checkWinCondition の message にする
   */
  applyWinResult?: (state: TState, result: GameResult) => TState;
  maskAction?: (state: TState, action: TAction, viewerId: string) => TAction | null;
  getTimeoutAction?: (state: TState, playerId: string) => TAction | null;
  explainInvalidAction?: (state: TState, action: TAction) => ActionRejection | undefined;
}

/** 単一フェーズのときの名前 */
export const DEFAULT_PHASE = "main";

/** フェーズ・手番の切り替えが無限に続いたときの上限（設定の誤りを早めに見つける） */
const MAX_TRANSITIONS = 100;

/** 型を消した手の定義（type ごとの Action を 1 つの関数で扱うため） */
type AnyMove<TState extends FlowState> = MoveConfig<TState, BaseGameAction>;

/**
 * 設定の誤り（存在しないフェーズ名・関数でない apply など）。defineFlowRuleset を呼んだ時点で、
 * 見つかった誤りをまとめて投げる（拡張機能を読み込んだ時点・uge-ext build / dev / テストで分かる）
 */
export class FlowConfigError extends Error {
  /** 見つかった誤り（1 行ずつ。どの設定かのパスつき） */
  readonly problems: string[];
  constructor(problems: string[]) {
    super(
      `[defineFlowRuleset] invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
    this.name = "FlowConfigError";
    this.problems = problems;
  }
}

const ACTIVE_MODES: readonly string[] = ["current", "all", "others"];
const isFunction = (v: unknown): boolean => typeof v === "function";
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * 設定を検査して、誤りを返す（無ければ空）。defineFlowRuleset が呼ぶ。
 * 関数で書いたもの（next の戻り値など）の中身は実行するまで分からないので、ここでは形だけを見る
 */
export function validateFlowConfig(config: unknown): string[] {
  const problems: string[] = [];
  if (!isPlainObject(config)) return ["the configuration must be an object"];
  if (!isFunction(config.setup)) problems.push("setup must be a function");
  if (!isFunction(config.checkWinCondition)) problems.push("checkWinCondition must be a function");
  if (
    config.minPlayers !== undefined &&
    !(Number.isInteger(config.minPlayers) && (config.minPlayers as number) >= 1)
  ) {
    problems.push(
      `minPlayers must be a positive integer (got ${JSON.stringify(config.minPlayers)})`,
    );
  }

  const phases = config.phases === undefined ? { [DEFAULT_PHASE]: {} } : config.phases;
  if (!isPlainObject(phases) || Object.keys(phases).length === 0) {
    problems.push("phases must be an object with at least one phase");
    return problems;
  }
  const names = Object.keys(phases);
  const known = names.map((n) => `"${n}"`).join(", ");
  const startPhase = config.startPhase ?? names[0];
  if (typeof startPhase !== "string" || !names.includes(startPhase)) {
    problems.push(`startPhase: unknown phase ${JSON.stringify(startPhase)} (phases: ${known})`);
  }

  const checkMoves = (moves: unknown, path: string) => {
    if (moves === undefined) return;
    if (!isPlainObject(moves)) {
      problems.push(`${path} must be an object of moves keyed by action type`);
      return;
    }
    for (const [type, move] of Object.entries(moves)) {
      if (move === undefined) continue;
      if (!isPlainObject(move)) {
        problems.push(`${path}.${type} must be an object with apply()`);
        continue;
      }
      if (!isFunction(move.apply)) problems.push(`${path}.${type}.apply must be a function`);
      for (const key of ["isValid", "enumerate"] as const) {
        if (move[key] !== undefined && !isFunction(move[key])) {
          problems.push(`${path}.${type}.${key} must be a function`);
        }
      }
    }
  };
  const checkTurn = (turn: unknown, path: string) => {
    if (turn === undefined) return;
    if (!isPlainObject(turn)) {
      problems.push(`${path} must be an object`);
      return;
    }
    if (turn.active !== undefined && !ACTIVE_MODES.includes(turn.active as string)) {
      problems.push(
        `${path}.active must be "current", "all" or "others" (got ${JSON.stringify(turn.active)})`,
      );
    }
    if (
      turn.maxMoves !== undefined &&
      !(Number.isInteger(turn.maxMoves) && (turn.maxMoves as number) >= 1)
    ) {
      problems.push(
        `${path}.maxMoves must be a positive integer (got ${JSON.stringify(turn.maxMoves)})`,
      );
    }
    if (turn.order !== undefined) {
      const order = turn.order as Record<string, unknown> | null;
      if (!isPlainObject(order) || !isFunction(order.first) || !isFunction(order.next)) {
        problems.push(`${path}.order must have first() and next() (see TurnOrder)`);
      }
    }
    for (const key of ["endIf", "onBegin", "onEnd", "skip"] as const) {
      if (turn[key] !== undefined && !isFunction(turn[key])) {
        problems.push(`${path}.${key} must be a function`);
      }
    }
  };

  checkMoves(config.moves, "moves");
  checkTurn(config.turn, "turn");
  // anytime でない手（手番の人が指せる手）が全体の moves にあるか
  const progressing = (moves: unknown) =>
    isPlainObject(moves) &&
    Object.values(moves).some((m) => isPlainObject(m) && m.anytime !== true);
  for (const name of names) {
    const phase = phases[name];
    const path = `phases.${name}`;
    if (!isPlainObject(phase)) {
      problems.push(`${path} must be an object`);
      continue;
    }
    checkMoves(phase.moves, `${path}.moves`);
    checkTurn(phase.turn, `${path}.turn`);
    if (typeof phase.next === "string" && !names.includes(phase.next)) {
      problems.push(`${path}.next: unknown phase "${phase.next}" (phases: ${known})`);
    } else if (
      phase.next !== undefined &&
      typeof phase.next !== "string" &&
      !isFunction(phase.next)
    ) {
      problems.push(`${path}.next must be a phase name or a function`);
    }
    for (const key of ["endIf", "onBegin", "onEnd"] as const) {
      if (phase[key] !== undefined && !isFunction(phase[key])) {
        problems.push(`${path}.${key} must be a function`);
      }
    }
    // 手番の人が指せる手が無く、終わる条件も無いフェーズは、そこで対局が止まる
    if (!progressing(phase.moves) && !progressing(config.moves) && phase.endIf === undefined) {
      problems.push(
        `${path} has no moves for the player on turn (only "anytime" moves or none) and no endIf: ` +
          "the game would get stuck in this phase",
      );
    }
  }
  return problems;
}

/**
 * ターン・フェーズの設定から GameRuleset を作る。返り値は普通のルールセットなので、
 * `defineGameExtension({ ruleset })` にそのまま渡せる
 */
export function defineFlowRuleset<
  TState extends FlowState,
  TAction extends BaseGameAction,
  TOptions = Record<string, unknown>,
>(config: FlowRulesetConfig<TState, TAction, TOptions>): GameRuleset<TState, TAction, TOptions> {
  // 設定の誤りは、遊んでいる最中ではなくここ（拡張機能を読み込んだ時点）でまとめて知らせる
  const problems = validateFlowConfig(config);
  if (problems.length > 0) throw new FlowConfigError(problems);

  const phases: Record<string, PhaseConfig<TState, TAction>> = config.phases ?? {
    [DEFAULT_PHASE]: {},
  };
  const phaseNames = Object.keys(phases);
  const startPhase = config.startPhase ?? phaseNames[0] ?? DEFAULT_PHASE;
  const knownPhases = phaseNames.map((n) => `"${n}"`).join(", ");

  /** context は、関数で書いた next / setPhase が返した名前のとき、どこから来たか */
  const phaseOf = (name: string, context?: string): PhaseConfig<TState, TAction> => {
    const phase = phases[name];
    if (!phase) {
      throw new Error(
        `[defineFlowRuleset] ${context ? `${context}: ` : ""}unknown phase ${JSON.stringify(name)} ` +
          `(phases: ${knownPhases})`,
      );
    }
    return phase;
  };

  const turnOf = (phase: string): TurnConfig<TState> => ({
    ...config.turn,
    ...phaseOf(phase).turn,
  });

  const orderOf = (phase: string): TurnOrder<TState> => turnOf(phase).order ?? TurnOrder.DEFAULT;

  /** そのフェーズで指せる手（フェーズの moves が全体の moves より優先） */
  const moveOf = (phase: string, type: string): AnyMove<TState> | undefined => {
    const own = (phaseOf(phase).moves as Record<string, unknown> | undefined)?.[type];
    const shared = (config.moves as Record<string, unknown> | undefined)?.[type];
    // FlowMoves は type ごとに Action を絞った定義なので、type で引いた後は基底の Action として扱う
    return (own ?? shared) as AnyMove<TState> | undefined;
  };

  const movesOf = (phase: string): AnyMove<TState>[] => {
    const merged = {
      ...(config.moves as Record<string, unknown> | undefined),
      ...(phaseOf(phase).moves as Record<string, unknown> | undefined),
    };
    return Object.values(merged).filter(Boolean) as AnyMove<TState>[];
  };

  const seatedIds = (state: TState): string[] =>
    Object.values(state.players ?? {}).filter((p): p is string => typeof p === "string");

  const defaultPlayOrder = (state: TState): string[] => {
    const players = state.players ?? {};
    return Object.keys(players)
      .map((k) => players[k])
      .filter((p): p is string => typeof p === "string");
  };

  const withFlow = (state: TState, flow: Partial<FlowContext>): TState => ({
    ...state,
    flow: { ...state.flow, ...flow },
  });

  /** 手番の設定から、手番に指せる人 */
  const activeFor = (phase: string, flow: FlowContext): string[] => {
    const mode = turnOf(phase).active ?? "current";
    if (mode === "all") return [...flow.playOrder];
    if (mode === "others") return flow.playOrder.filter((p) => p !== flow.currentPlayer);
    return flow.currentPlayer ? [flow.currentPlayer] : [];
  };

  const isSimultaneous = (phase: string) => (turnOf(phase).active ?? "current") !== "current";

  const maxMovesOf = (phase: string): number | undefined =>
    turnOf(phase).maxMoves ?? (isSimultaneous(phase) ? 1 : undefined);

  /** 状態遷移の回数を数える（設定の誤りで手番・フェーズが無限に切り替わらないように） */
  interface Budget {
    left: number;
  }
  const spend = (budget: Budget) => {
    budget.left -= 1;
    if (budget.left < 0) {
      throw new Error(
        "[defineFlowRuleset] Too many turn / phase transitions in one action " +
          "(check phase.endIf / turn.skip / order.next)",
      );
    }
  };

  const hook = (state: TState, rng: IGameRNG | undefined) => ({ flow: state.flow, rng });

  /** pos の手番を始める（skip を考慮）。全員が飛ばされたらフェーズを終える */
  const beginTurn = (
    state: TState,
    pos: number,
    rng: IGameRNG | undefined,
    budget: Budget,
  ): TState => {
    spend(budget);
    const phase = state.flow.phase;
    const turn = turnOf(phase);
    const order = state.flow.playOrder;
    if (order.length === 0) return { ...state, activePlayers: [] };

    // skip されたプレイヤーを飛ばす（飛ばした手番も「回ってきた」ものとして次を決める）
    let candidate: number | undefined = pos;
    let skipped = 0;
    while (candidate !== undefined) {
      const playerId = order[candidate];
      if (playerId !== undefined && !turn.skip?.(state, playerId)) break;
      skipped += 1;
      candidate =
        skipped >= order.length
          ? undefined
          : orderOf(phase).next(state, { ...state.flow, playOrderPos: candidate });
    }
    if (candidate === undefined) return endPhase(state, undefined, rng, budget);

    const currentPlayer = order[candidate] ?? null;
    let next = withFlow(state, {
      turn: state.flow.turn + 1,
      playOrderPos: candidate,
      currentPlayer,
      numMoves: {},
    });
    next = { ...next, activePlayers: activeFor(phase, next.flow) };
    if (turn.onBegin) next = turn.onBegin(next, hook(next, rng));
    return next;
  };

  /** 今の手番を終えて次の手番へ（順番が尽きたらフェーズを終える） */
  const endTurn = (state: TState, rng: IGameRNG | undefined, budget: Budget): TState => {
    const phase = state.flow.phase;
    const turn = turnOf(phase);
    const next = turn.onEnd ? turn.onEnd(state, hook(state, rng)) : state;
    if (isFinished(next)) return finish(next);
    const pos = orderOf(phase).next(next, next.flow);
    if (pos === undefined) return endPhase(next, undefined, rng, budget);
    return beginTurn(next, pos, rng, budget);
  };

  /** 今のフェーズを終えて次のフェーズへ（target があればそこへ） */
  const endPhase = (
    state: TState,
    target: string | undefined,
    rng: IGameRNG | undefined,
    budget: Budget,
  ): TState => {
    const current = phaseOf(state.flow.phase);
    const next = current.onEnd ? current.onEnd(state, hook(state, rng)) : state;
    if (isFinished(next)) return finish(next);
    let nextName: string;
    if (target !== undefined) {
      nextName = target;
    } else if (typeof current.next === "function") {
      const returned = current.next(next);
      nextName = returned ?? state.flow.phase;
      // 関数が返した名前は実行するまで分からないので、ここで確かめてどこの誤りかを知らせる
      if (returned !== undefined) phaseOf(returned, `phases.${state.flow.phase}.next returned`);
    } else {
      nextName = current.next ?? state.flow.phase;
    }
    return beginPhase(next, nextName, rng, budget);
  };

  const beginPhase = (
    state: TState,
    name: string,
    rng: IGameRNG | undefined,
    budget: Budget,
  ): TState => {
    spend(budget);
    const phase = phaseOf(name);
    let next = withFlow(state, { phase: name });
    if (phase.onBegin) next = phase.onBegin(next, hook(next, rng));
    if (isFinished(next)) return finish(next);
    if (phase.endIf?.(next, { flow: next.flow })) return endPhase(next, undefined, rng, budget);
    return beginTurn(next, orderOf(name).first(next, next.flow), rng, budget);
  };

  const isFinished = (state: TState) => config.checkWinCondition(state).isFinished;
  const finish = (state: TState): TState => ({ ...state, activePlayers: [] });

  const canStart = (state: TState): boolean => {
    if (state.status !== "WAITING") return false;
    const seats = Object.values(state.players ?? {});
    const seated = seatedIds(state).length;
    const needed = config.minPlayers ?? seats.length;
    return seated > 0 && seated >= needed;
  };

  /** 手番・フェーズの上で、その手を指せるか（盤面の条件 isValid の前に見るもの） */
  const findMove = (state: TState, action: BaseGameAction): AnyMove<TState> | undefined => {
    if (state.status !== "PLAYING" || !state.flow || !action.playerId) return undefined;
    const move = moveOf(state.flow.phase, action.type);
    if (!move) return undefined;
    if (!move.anytime && !(state.activePlayers ?? []).includes(action.playerId)) return undefined;
    return move;
  };

  const isValidAction = (state: TState, action: TAction): boolean => {
    // 開始はヘルパーが受け持つ（開始時の処理は onStart に書く）
    if (action.type === "START") return canStart(state);
    const move = findMove(state, action);
    if (!move) return false;
    return move.isValid?.(state, action, { playerId: action.playerId, flow: state.flow }) ?? true;
  };

  const start = (state: TState, rng: IGameRNG | undefined): TState => {
    const budget: Budget = { left: MAX_TRANSITIONS };
    const playOrder = (config.playOrder ?? defaultPlayOrder)(state);
    let next: TState = {
      ...state,
      status: "PLAYING",
      flow: {
        phase: startPhase,
        turn: 0,
        playOrder,
        playOrderPos: 0,
        currentPlayer: null,
        numMoves: {},
      },
    };
    if (config.onStart) next = config.onStart(next, hook(next, rng));
    if (isFinished(next)) return finish(next);
    return beginPhase(next, startPhase, rng, budget);
  };

  const reduce = (state: TState, action: TAction, rng?: IGameRNG): TState => {
    if (action.type === "START") return canStart(state) ? start(state, rng) : state;
    const move = findMove(state, action);
    if (!move) return state;
    const playerId = action.playerId!;
    const phase = state.flow.phase;
    const wasActive = (state.activePlayers ?? []).includes(playerId);

    // 手の中で呼ばれたイベント（この呼び出しの中だけの記録）
    let turnEnded = false;
    let phaseTarget: string | undefined;
    let phaseEnded = false;
    const events: FlowEvents = {
      endTurn: () => {
        turnEnded = true;
      },
      endPhase: () => {
        phaseEnded = true;
      },
      setPhase: (name: string) => {
        // 存在しないフェーズは手を指した時点で失敗させる（どの手から呼んだかを添える）
        phaseOf(name, `setPhase() in the ${action.type} move of phase "${phase}"`);
        phaseEnded = true;
        phaseTarget = name;
      },
    };
    let next = move.apply(state, action, { playerId, flow: state.flow, rng, events });
    // ルールが flow を落としても手番の情報は引き継ぐ（フェーズの切り替えはイベントで行う）
    if (!next.flow) next = { ...next, flow: state.flow };
    if (isFinished(next)) return finish(next);

    // 手番に数える（anytime の手を手番の外で指したときは数えない）
    if (wasActive) {
      const count = (next.flow.numMoves[playerId] ?? 0) + 1;
      next = withFlow(next, { numMoves: { ...next.flow.numMoves, [playerId]: count } });
      const max = maxMovesOf(phase);
      if (max !== undefined && count >= max) turnEnded = true;
    }

    const budget: Budget = { left: MAX_TRANSITIONS };
    const check: CheckContext = { playerId, flow: next.flow };
    if (phaseEnded || phaseOf(phase).endIf?.(next, check)) {
      return endPhase(next, phaseTarget, rng, budget);
    }
    if (!turnEnded && turnOf(phase).endIf?.(next, check)) turnEnded = true;

    if (isSimultaneous(phase)) {
      // 同時手番: 指し終えた人を手番から外し、全員が指し終えたら手番を終える
      if (!turnEnded || !wasActive) return next;
      const remaining = (next.activePlayers ?? []).filter((p) => p !== playerId);
      next = { ...next, activePlayers: remaining };
      if (remaining.length > 0) return next;
      return endTurn(next, rng, budget);
    }
    return turnEnded ? endTurn(next, rng, budget) : next;
  };

  const getLegalActions = (state: TState, playerId: string): TAction[] => {
    if (state.status !== "PLAYING" || !state.flow) return [];
    const active = (state.activePlayers ?? []).includes(playerId);
    const result: TAction[] = [];
    for (const move of movesOf(state.flow.phase)) {
      if (!move.enumerate || (!move.anytime && !active)) continue;
      for (const candidate of move.enumerate(state, playerId)) {
        // enumerate は type ごとの Action を返す。playerId を付けて全体の Action として検証する
        const action = { ...candidate, playerId } as TAction;
        if (isValidAction(state, action)) result.push(action);
      }
    }
    return result;
  };

  const getInitialState = (options?: TOptions, rng?: IGameRNG): TState =>
    // setup は flow を除いた状態を返すので、ここで足して完全な状態にする
    ({
      ...config.setup(options, rng),
      flow: {
        phase: startPhase,
        turn: 0,
        playOrder: [],
        playOrderPos: 0,
        currentPlayer: null,
        numMoves: {},
      },
    }) as unknown as TState;

  return {
    getInitialState,
    actionSchema: config.actionSchema,
    usesRng: config.usesRng,
    scoreRange: config.scoreRange,
    // 開始時に手番・フェーズを準備するので、席がそろわない START をエンジンに組み込みで開始させない
    ownsStart: true,
    isValidAction,
    reduce,
    checkWinCondition: config.checkWinCondition,
    applyWinResult: config.applyWinResult,
    maskAction: config.maskAction,
    getTimeoutAction: config.getTimeoutAction,
    explainInvalidAction: config.explainInvalidAction,
    getLegalActions,
  };
}
