// packages/shared/rl/RlEnvironment.ts
//
// 強化学習の環境（Gym 風の Reset / Step と、木探索用の Simulate）。gRPC などの通信には依存しない。
// 学習サーバー（apps/rl-server）が gRPC の殻をかぶせて使う。契約は apps/ml/README.md と game.proto の TrainingService:
//   - 観測・合法手は「次に行動するプレイヤー」視点（自己対戦では 1 クライアントが全員を操作するため）。終局時は手を指した本人の視点
//   - 報酬は手を指したプレイヤー視点で、終局時のみ非ゼロ（勝 1 / 負 -1 / 引分 0.5）
// 手は行動 ID からテンソルアダプタで復元したもの（クライアントの JSON ではない）なので、actionSchema の検証はしない。
// 組み込みアクション（JOIN / START / TIMEOUT）は Reset だけが使い、Step / Simulate はルールセットが受け付ける手だけを適用する
// （本番のサーバーの dispatchAction と同じ）。
import {
  isValidScoreRange,
  normalizedUtility,
  type AnyRuleset,
  type BaseGameAction,
  type BaseGameState,
  type GameResult,
  type IAITensorAdapter,
  type ScoreRange,
  type TensorSpec,
} from "@engine/sdk";
import { UniversalEngine, type UniversalEngineOptions } from "@engine/shared/UniversalEngine";
import { withSeatCount } from "@engine/shared/seats";

export type AnyTensorAdapter = IAITensorAdapter<BaseGameState, BaseGameAction>;
type Engine = UniversalEngine<BaseGameState, BaseGameAction>;

/** 1 つのゲーム（の版）を学習に使うための組 */
export interface RlGame {
  ruleset: AnyRuleset;
  adapter: AnyTensorAdapter;
}

/**
 * アダプタが宣言したテンソルの形（IAITensorAdapter.spec）。宣言が無ければ null。
 * 宣言が壊れている（行動の数・形が正の整数でない）ときは、学習が始まる前に分かるよう例外にする
 */
export function tensorSpecOf(adapter: AnyTensorAdapter): TensorSpec | null {
  const spec = adapter.spec;
  if (!spec) return null;
  const positive = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
  if (
    !positive(spec.actionCount) ||
    spec.observationShape.length === 0 ||
    !spec.observationShape.every(positive)
  ) {
    throw new Error(
      `Invalid tensor spec: actionCount and observationShape must be positive integers (got ${JSON.stringify(spec)})`,
    );
  }
  return spec;
}

/** 観測と合法手が宣言（spec）と合っているか確かめる。宣言が無ければ何もしない */
function checkAgainstSpec(adapter: AnyTensorAdapter, tensor: number[], legal: number[]): void {
  const spec = tensorSpecOf(adapter);
  if (!spec) return;
  const length = spec.observationShape.reduce((a, b) => a * b, 1);
  if (tensor.length !== length) {
    throw new Error(
      `encodeState returned ${tensor.length} values, but spec.observationShape [${spec.observationShape}] needs ${length}`,
    );
  }
  const bad = legal.find((id) => !Number.isInteger(id) || id < 0 || id >= spec.actionCount);
  if (bad !== undefined) {
    throw new Error(
      `encodeLegalActions returned ${bad}, outside spec.actionCount ${spec.actionCount}`,
    );
  }
}

/** Reset / Step / Simulate の結果 */
export interface RlTransition {
  /** observerId 視点の状態テンソル */
  stateTensor: number[];
  /** observerId の合法手（終局時は空） */
  legalActionIds: number[];
  /** 手を指したプレイヤー視点の報酬（終局時のみ非ゼロ。Reset では 0） */
  reward: number;
  isFinished: boolean;
  activePlayers: string[];
  /** 局面の完全な状態（マスクなし）。Simulate の親局面として使う */
  stateJson: string;
}

/**
 * 手を指したプレイヤー視点の報酬。終局していなければ 0。
 * ゲームが利得（scores）と範囲（range）を持てば、利得を 0〜1 に直した値を -1〜1 にしたもの（2u − 1。引き分けの水準が 0）。
 * 無ければ 勝 1 / 負 -1 / 引分 0.5
 */
export function rewardFor(result: GameResult, playerId: string, range?: ScoreRange): number {
  if (!result.isFinished) return 0;
  if (isValidScoreRange(range) && typeof result.scores?.[playerId] === "number") {
    return 2 * normalizedUtility(result, playerId, range) - 1;
  }
  if (result.winnerIds?.includes(playerId)) return 1;
  if (result.winnerIds && result.winnerIds.length > 0) return -1;
  return 0.5;
}

/**
 * 局面を観測にする。観測者は次に行動するプレイヤー（activePlayers[0]）、終局時（と手番が空のとき）は mover。
 * Reset（mover なし）で手番が空なら、観測者は "" で合法手は空
 */
export function observe(
  game: RlGame,
  state: BaseGameState,
  mover?: string,
): Omit<RlTransition, "stateJson"> {
  const result = game.ruleset.checkWinCondition(state);
  const activePlayers = state.activePlayers || [];
  const observerId = (!result.isFinished && activePlayers[0]) || mover || "";
  const stateTensor = game.adapter.encodeState(state, observerId);
  const legalActionIds =
    result.isFinished || !observerId ? [] : game.adapter.encodeLegalActions(state, observerId);
  checkAgainstSpec(game.adapter, stateTensor, legalActionIds);
  return {
    stateTensor,
    legalActionIds,
    reward: mover === undefined ? 0 : rewardFor(result, mover, game.ruleset.scoreRange),
    isFinished: result.isFinished,
    activePlayers,
  };
}

/** 行動 ID を手に戻して適用する。不正な手なら false（decode の例外はそのまま投げる） */
function applyActionId(
  engine: Engine,
  adapter: AnyTensorAdapter,
  playerId: string,
  actionId: number,
  timestamp?: number,
): boolean {
  const action = adapter.decodeAction(engine.getState(), actionId, playerId);
  action.playerId = playerId;
  if (timestamp !== undefined) action.timestamp = timestamp;
  return engine.dispatch(action, { builtin: false });
}

/** 不正な手（ルールセットが受け付けない・手番でない） */
export class RlInvalidActionError extends Error {
  constructor() {
    super("Invalid action or not your turn");
    this.name = "RlInvalidActionError";
  }
}

/**
 * 1 局分の環境。Reset で全席を埋めて開始し、Step で 1 手ずつ進める。同じ環境で Reset を繰り返して何局でも回せる
 */
export class RlEnvironment {
  readonly game: RlGame;
  private readonly options: UniversalEngineOptions & Record<string, unknown>;
  private current: Engine;

  /** options はエンジンとルールセットの getInitialState に渡る（部屋作成の options と同じ） */
  constructor(game: RlGame, options: UniversalEngineOptions & Record<string, unknown> = {}) {
    this.game = game;
    this.options = options;
    this.current = this.createEngine();
  }

  /** 今の局のエンジン（Reset のたびに作り直す） */
  get engine(): Engine {
    return this.current;
  }

  /** 人数が分かっていれば、ホストのカスタムマッチと同じ書き方（playersConfig の長さ）で席の数を伝える */
  private createEngine(players = 0): Engine {
    const options = players > 0 ? withSeatCount(this.options, players) : this.options;
    return new UniversalEngine<BaseGameState, BaseGameAction>(this.game.ruleset, options);
  }

  /**
   * 新しい局を始める。全席に playerIds（省略時は player_1, player_2, ...）を着席させて開始する。
   * エンジンは局ごとに作り直す（乱数のシード・持ち時間の設定がエンジンの生成時に決まり、前の局の履歴も残さないため）。
   * 着席・開始はエンジンの組み込み JOIN / START
   */
  reset(playerIds: readonly string[] = []): RlTransition {
    const engine = (this.current = this.createEngine(playerIds.length));
    const state = engine.getState();
    if (state.players) {
      const slotKeys = Object.keys(state.players);
      const seated = slotKeys.map((_, i) => playerIds[i] || `player_${i + 1}`);
      slotKeys.forEach((slot, i) => {
        engine.dispatch({ type: "JOIN", playerId: seated[i]!, slot });
      });
      if (engine.getState().status === "WAITING") {
        engine.dispatch({ type: "START", playerId: seated[0]!, timestamp: Date.now() });
      }
    }
    return this.transition();
  }

  /** playerId が actionId を指す。不正な手なら RlInvalidActionError */
  step(playerId: string, actionId: number): RlTransition {
    if (!applyActionId(this.engine, this.game.adapter, playerId, actionId, Date.now())) {
      throw new RlInvalidActionError();
    }
    return this.transition(playerId);
  }

  private transition(mover?: string): RlTransition {
    const state = this.engine.getState();
    return { ...observe(this.game, state, mover), stateJson: JSON.stringify(state) };
  }
}

/** Simulate の失敗（不正な手・壊れた局面など）。Batch で個別に返すため例外にしない */
export type SimulateResult = ({ ok: true } & RlTransition) | { ok: false; error: string };

/** simulateState の結果。next は適用後の局面（オブジェクトのまま。呼び出し側が覚えておける） */
export type SimulateStateResult =
  | ({ ok: true; next: BaseGameState } & Omit<RlTransition, "stateJson">)
  | { ok: false; error: string };

/**
 * 任意の局面に 1 手適用する（木探索用・副作用なし）。
 * エンジンの生成コスト（1 回あたり約 25µs）を避けるため、ゲームごとにエンジンを使い回す。呼び出しは同期なので共有しても安全
 */
export class RlSimulator {
  private readonly engines = new Map<string, Engine>();

  simulate(
    key: string,
    game: RlGame,
    stateJson: string,
    playerId: string,
    actionId: number,
  ): SimulateResult {
    let state: BaseGameState;
    try {
      state = JSON.parse(stateJson);
    } catch {
      return { ok: false, error: "state_json is not valid JSON" };
    }
    const result = this.simulateState(key, game, state, playerId, actionId);
    if (!result.ok) return result;
    const { next, ...observed } = result;
    return { ...observed, stateJson: JSON.stringify(next) };
  }

  /**
   * 局面のオブジェクトに 1 手適用する（JSON を介さない。学習サーバーが覚えている局面の木探索用）。
   * state は書き換えない（エンジンは適用前に複製する）ので、同じ局面から何度でも呼べる
   */
  simulateState(
    key: string,
    game: RlGame,
    state: BaseGameState,
    playerId: string,
    actionId: number,
  ): SimulateStateResult {
    const engine = this.engineFor(key, game.ruleset);
    engine.loadState(state);
    try {
      if (!applyActionId(engine, game.adapter, playerId, actionId)) {
        return { ok: false, error: new RlInvalidActionError().message };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const next = engine.getState();
    const observed = observe(game, next, playerId);
    // 終局時はエンジンがハッシュ履歴に追記する。使い回しで無限に増えないよう切り詰める
    if (observed.isFinished) engine.takeSnapshot();
    return { ok: true, next, ...observed };
  }

  private engineFor(key: string, ruleset: AnyRuleset): Engine {
    const cached = this.engines.get(key);
    if (cached) return cached;
    const engine = new UniversalEngine<BaseGameState, BaseGameAction>(ruleset, { autoHash: false });
    this.engines.set(key, engine);
    return engine;
  }
}
