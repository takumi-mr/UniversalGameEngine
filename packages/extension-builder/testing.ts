// packages/extension-builder/testing.ts
//
// ゲームの作者向けのテストの道具（公開名 @takumi-mr/uge-extension-builder/testing）。
// ビルダーが同梱しているエンジン（UniversalEngine）でルールセットを動かし、サーバーと同じ経路で手を指す:
//   着席していない人の手は拒否 → クライアント由来のアクションの検証（構造 + actionSchema）→
//   組み込みアクションを無効にして dispatch → 拒否したら explainInvalidAction の理由
// 状態は開発時と同じく凍結されるので、reduce が state を書き換えるとここで落ちる。
// 時刻はこの対局の中だけの時計（now）で進むので、締切・時間切れも決まった値で確かめられる。
//
//   const match = createTestMatch(MyRuleset, { players: ["alice", "bob"], seed: "s1" });
//   match.act("alice", { type: "PLACE", index: 4 });
//   expect(match.view("bob").hand).toBe("?");
//   expect(match.tryAct("alice", { type: "PLACE", index: 4 })).toMatchObject({ ok: false });
//   match.playRandom();
//   expect(match.finished).toBe(true);
//
// 公開する型は SDK の型だけで書く（d.ts が作者のプロジェクトの @takumi-mr/uge-sdk だけを参照するように）。
import {
  effectiveDeadline,
  type ActionRejection,
  type BaseGameAction,
  type BaseGameState,
  type GameRecord,
  type GameResult,
  type GameRuleset,
  type IGameEngine,
  type IGameRNG,
  type TurnClock,
} from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { seatShortageHint, withSeatCount } from "@engine/shared/seats";
import { ReplayEngine } from "@engine/shared/ReplayEngine";
import { ProvablyFairRNG } from "@engine/shared/utils/ProvablyFairRNG";

/** 観戦者として見るときの閲覧者 ID（サーバーと同じ） */
export const SPECTATOR = "SPECTATOR";

/** テストの対局の既定の開始時刻（epoch ms） */
export const DEFAULT_TEST_NOW = 1_700_000_000_000;

export interface TestMatchOptions<TOptions = Record<string, unknown>> {
  /** 着席するプレイヤー（state.players の空席に順に座る）。席の無いゲームは空でよい */
  players: string[];
  /** 乱数のシード（serverSeed と clientSeed の両方に使う）。既定 "test" */
  seed?: string;
  /** 部屋作成時の options（ルールセットの getInitialState に渡る） */
  options?: TOptions;
  /** 部屋の持ち時間（1 手あたり）。非同期対局を確かめるとき */
  turnClock?: Pick<TurnClock, "limitMs" | "async">;
  /** 着席の後に開始する（組み込みの START）。既定 true */
  start?: boolean;
  /** 開始時刻（epoch ms）。既定 DEFAULT_TEST_NOW */
  now?: number;
}

/**
 * 手を拒否した理由（サーバーが本人に返す action-rejected と同じ）。
 * scope が "game" ならルールセットの explainInvalidAction の理由、"engine" なら共通の理由
 * （NOT_SEATED / MALFORMED / NOT_PLAYING / NOT_YOUR_TURN / INVALID）
 */
export interface TestRejection extends ActionRejection {
  scope: "game" | "engine";
  /** MALFORMED のときの検証のメッセージ */
  message?: string;
}

export type TestActResult = { ok: true } | { ok: false; rejection: TestRejection };

/** act() で手が拒否されたときのエラー */
export class TestMatchError extends Error {
  readonly rejection: TestRejection;
  constructor(playerId: string, action: unknown, rejection: TestRejection) {
    const type = (action as { type?: unknown } | null)?.type;
    super(
      `${playerId}'s ${typeof type === "string" ? type : "action"} was rejected: ` +
        `${rejection.scope}/${rejection.code}${rejection.message ? ` (${rejection.message})` : ""}`,
    );
    this.name = "TestMatchError";
    this.rejection = rejection;
  }
}

export interface PlayRandomOptions {
  /** 手を選ぶ乱数のシード（ルールの乱数とは別）。既定 "random" */
  seed?: string;
  /** これだけ指しても終わらなければ失敗する。既定 10,000 */
  maxSteps?: number;
  /** 1 手ごとに呼ぶ（局面の検査など） */
  onStep?: (playerId: string, action: BaseGameAction) => void;
}

/** 文字列のシードから作る小さな乱数（手の選択用。ルールの乱数には使わない） */
function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * ルールセットを直接呼ぶテスト用の乱数（エンジンが渡すものと同じ Provably Fair の乱数）。
 * `R.getInitialState(options, createTestRng("s1"))` のように使う
 */
export function createTestRng(seed = "test"): IGameRNG {
  return new ProvablyFairRNG(seed, seed, 0);
}

/** サーバーと同じ経路でルールセットを動かすテストの対局 */
export class TestMatch<TState extends BaseGameState, TAction extends BaseGameAction> {
  /** エンジン（状態の読み出し・記録の取り出しなど、道具に無い操作に使う） */
  readonly engine: IGameEngine<TState, TAction>;
  /** この対局の時計（epoch ms）。手を指すとこの時刻が timestamp になる */
  now: number;
  readonly #engine: UniversalEngine<TState, TAction>;
  readonly #ruleset: GameRuleset<TState, TAction>;
  /** 着席させる人数（席が足りないときの説明に使う） */
  readonly #playerCount: number;

  constructor(ruleset: GameRuleset<TState, TAction>, options: TestMatchOptions) {
    const seed = options.seed ?? "test";
    this.#ruleset = ruleset;
    this.#playerCount = options.players.length;
    this.#engine = new UniversalEngine<TState, TAction>(ruleset, {
      ...withSeatCount(options.options, options.players.length),
      serverSeed: seed,
      clientSeed: seed,
      ...(options.turnClock ? { turnClock: options.turnClock } : {}),
    });
    this.engine = this.#engine;
    this.now = options.now ?? DEFAULT_TEST_NOW;
    for (const playerId of options.players) this.join(playerId);
    if (options.start !== false) this.start();
  }

  /** 今の状態（マスクなし） */
  get state(): TState {
    return this.#engine.getState();
  }

  /** viewer（プレイヤー ID か SPECTATOR）から見える状態。Secret は展開・伏せ字化される */
  view(viewer: string): TState {
    return this.#engine.getMaskedState(viewer);
  }

  /** そのアクションが viewer にどう配られるか（ルールセットの maskAction。null なら配られない） */
  actionSeenBy(action: TAction, viewer: string): TAction | null {
    return this.#engine.getMaskedAction(action, viewer);
  }

  /** 手番のプレイヤー */
  get activePlayers(): string[] {
    return [...(this.state.activePlayers ?? [])];
  }

  /**
   * AI（playerId）に渡す局面（サーバーの getAiView と同じ）。見えない情報があればその視点でマスクした状態、
   * 無ければ完全な状態
   */
  aiView(playerId: string): { view: TState; hiddenInformation: boolean } {
    const hiddenInformation = this.#engine.hasHiddenInformationFor(playerId);
    return { view: hiddenInformation ? this.view(playerId) : this.state, hiddenInformation };
  }

  /** playerId の合法手 */
  legalActions(playerId: string): TAction[] {
    return this.#engine.getLegalActions(playerId);
  }

  /** 勝敗判定 */
  get result(): GameResult {
    return this.#engine.checkWinCondition();
  }

  get finished(): boolean {
    return this.state.status === "FINISHED";
  }

  /** これまでの全アクション（組み込みの JOIN / START も含む） */
  get history(): TAction[] {
    return [...this.#engine.history];
  }

  /** リプレイ記録（終局していればサーバーシードも開示される） */
  record(): GameRecord<TState, TAction> {
    return this.#engine.getGameRecord("test");
  }

  /** 着席する（組み込みの JOIN）。座れなければ失敗する */
  join(playerId: string, slot?: string): this {
    const state = this.state;
    // 席の概念が無いゲーム（パズルなど）は着席しない
    if (!state.players || Object.keys(state.players).length === 0) return this;
    if (!this.#engine.dispatch({ type: "JOIN", playerId, slot, timestamp: this.now })) {
      throw new Error(
        `[TestMatch] ${playerId} could not take a seat${slot ? ` ${slot}` : ""}: ` +
          seatShortageHint(state, this.#playerCount),
      );
    }
    return this;
  }

  /** 開始する（組み込みの START。サーバーが人数のそろった部屋を開始するのと同じ） */
  start(): this {
    if (this.state.status !== "WAITING") return this;
    const first = Object.values(this.state.players ?? {}).find((p) => typeof p === "string");
    const ok = this.#engine.dispatch({
      type: "START",
      ...(typeof first === "string" ? { playerId: first } : {}),
      timestamp: this.now,
    });
    if (!ok || this.state.status === "WAITING") {
      throw new Error("[TestMatch] the game could not be started (are all required seats filled?)");
    }
    return this;
  }

  /** 離席する（組み込みの LEAVE。対局中なら敗北として扱われる） */
  leave(playerId: string): this {
    if (!this.#engine.dispatch({ type: "LEAVE", playerId, timestamp: this.now })) {
      throw new Error(`[TestMatch] ${playerId} could not leave`);
    }
    return this;
  }

  /**
   * クライアントからの手として指す（サーバーの dispatchAction と同じ経路）。拒否されたら理由を返す
   */
  tryAct(playerId: string, action: unknown): TestActResult {
    const reject = (rejection: TestRejection): TestActResult => ({ ok: false, rejection });
    const state = this.state;
    const type = (action as { type?: unknown } | null)?.type;
    // サーバーは開始前の手を START / RESET 以外受け付けない（socket の dispatch-action）
    if (state.status !== "PLAYING" && type !== "START" && type !== "RESET") {
      return reject({ scope: "engine", code: "NOT_PLAYING" });
    }
    const seats = state.players ? Object.values(state.players) : [];
    if (seats.length > 0 && !seats.includes(playerId)) {
      return reject({ scope: "engine", code: "NOT_SEATED" });
    }
    const validated = this.#engine.validateClientAction(action);
    if (!validated.ok) {
      return reject({ scope: "engine", code: "MALFORMED", message: validated.message });
    }
    const stamped = { ...validated.action, playerId, timestamp: this.now } as TAction;
    if (this.#engine.dispatch(stamped, { builtin: false })) return { ok: true };

    const reason = this.#engine.explainInvalidAction(stamped);
    if (reason) return reject({ scope: "game", ...reason });
    const now = this.state;
    if (now.status !== "PLAYING") return reject({ scope: "engine", code: "NOT_PLAYING" });
    if (now.activePlayers && !now.activePlayers.includes(playerId)) {
      return reject({ scope: "engine", code: "NOT_YOUR_TURN" });
    }
    return reject({ scope: "engine", code: "INVALID" });
  }

  /** クライアントからの手として指す。拒否されたら TestMatchError を投げる */
  act(playerId: string, action: unknown): this {
    const result = this.tryAct(playerId, action);
    if (!result.ok) throw new TestMatchError(playerId, action, result.rejection);
    return this;
  }

  /** 時計を進める */
  advance(ms: number): this {
    this.now += ms;
    return this;
  }

  /**
   * 締切（ルールセットの turnDeadline と部屋の持ち時間の早い方）まで時計を進め、手番の全員を時間切れにする
   * （サーバーの deadlineSweeper と同じ）。時間切れを適用できたプレイヤーを返す
   */
  timeout(): string[] {
    const deadline = effectiveDeadline(this.state);
    if (deadline === undefined) throw new Error("[TestMatch] there is no deadline to time out");
    this.now = Math.max(this.now, deadline);
    const timedOut: string[] = [];
    for (const playerId of this.activePlayers) {
      if (this.#engine.dispatch({ type: "TIMEOUT", playerId, timestamp: this.now })) {
        timedOut.push(playerId);
      }
    }
    return timedOut;
  }

  /**
   * 手番の人が合法手からランダムに指すのを、終局するまで続ける。
   * 終わらない・手番の誰も指せない（ルールの誤り）ときは失敗する。合法手がスキーマを通らなければ act が失敗する
   */
  playRandom(options: PlayRandomOptions = {}): this {
    const random = seededRandom(options.seed ?? "random");
    const maxSteps = options.maxSteps ?? 10_000;
    for (let step = 0; step < maxSteps && !this.finished; step++) {
      const candidates = this.activePlayers.flatMap((playerId) =>
        this.legalActions(playerId).map((action) => ({ playerId, action })),
      );
      if (candidates.length === 0) {
        throw new Error(
          `[TestMatch] nobody can move but the game is not finished ` +
            `(activePlayers: ${JSON.stringify(this.activePlayers)})`,
        );
      }
      const { playerId, action } = candidates[Math.floor(random() * candidates.length)]!;
      // 合法手は playerId 付きで返ってくるが、クライアントは送らないので外して送る
      const { playerId: _omit, timestamp: _ts, ...clientAction } = action;
      this.act(playerId, clientAction);
      options.onStep?.(playerId, action);
    }
    if (!this.finished) throw new Error(`[TestMatch] the game did not finish in ${maxSteps} moves`);
    return this;
  }

  /** リプレイ記録から最初から指し直し、各手のハッシュが一致することを確かめる（決定論の確認） */
  verifyReplay(): void {
    const record = this.record();
    new ReplayEngine(this.#ruleset, record).verify(record);
  }
}

/** サーバーと同じ経路でルールセットを動かすテストの対局を作る（既定で全員が着席して開始する） */
export function createTestMatch<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
  TOptions = Record<string, unknown>,
>(
  ruleset: GameRuleset<TState, TAction, TOptions>,
  options: TestMatchOptions<TOptions>,
): TestMatch<TState, TAction> {
  // TOptions はルールセットの getInitialState に渡すだけなので、エンジンの中では基底の options として扱う
  return new TestMatch(
    ruleset as unknown as GameRuleset<TState, TAction>,
    options as TestMatchOptions,
  );
}
