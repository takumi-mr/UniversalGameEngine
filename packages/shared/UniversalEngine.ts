import { deepFreeze } from "@engine/shared/utils/freeze";
import {
  isSecret,
  type BaseGameState,
  type BaseGameAction,
  type BuiltinAction,
  type GameRuleset,
  type GameRecord,
  type GameResult,
  type IGameRNG,
  type IGameEngine,
  type DispatchOptions,
  type EngineReplayData,
  type ClientActionResult,
  type ActionRejection,
  type TurnClock,
  validateClientAction,
  effectiveDeadline,
} from "@engine/sdk";
import { ProvablyFairRNG } from "@engine/shared/utils/ProvablyFairRNG";
import { sha256, generateRandomSeed } from "@engine/shared/utils/crypto";
import { combineClientSeed } from "@engine/shared/utils/combineClientSeed";
import { calculateStateHash } from "@engine/shared/utils/hash";
import { type CloneStrategy, StructuredCloneStrategy } from "@engine/shared/utils/CloneStrategy";

/** エンジンが状態に追加する内部フィールド（サーバーシード）。テストで参照する場合はこの型にキャストする */
export interface InternalGameState extends BaseGameState {
  prngSecret?: string;
}

export interface UniversalEngineOptions {
  autoHash?: boolean;
  hashInterval?: number;
  maxHistorySize?: number;
  /**
   * true にすると、JOIN 時に各プレイヤーが提出した clientSeed を蓄積し、
   * WAITING → PLAYING に遷移する瞬間（START）に全員分を決定的に合成してから確定する。
   * 未指定（既定 false）なら、コンストラクタ時点の clientSeed をそのまま使う従来動作のまま。
   */
  combineClientSeedOnStart?: boolean;
  /**
   * 部屋の持ち時間（1 手あたり）。指定すると状態の turnClock に記録し、手番が変わるたびに締切を引き直す
   * （締切を過ぎるとホストが組み込みの TIMEOUT を dispatch する）。async は非同期対局（日単位）の印
   */
  turnClock?: Pick<TurnClock, "limitMs" | "async">;
}

/**
 * options のうちエンジン自身が解釈するキー。乱数のシードとハッシュ・履歴の設定で、
 * クライアントに指定させると乱数の予測や検証の無効化ができてしまう。
 * サーバーは部屋作成時にこれらをクライアントの options から取り除く（clientSeed だけは受け付けてよい）。
 */
export const ENGINE_RESERVED_OPTION_KEYS = [
  "serverSeed",
  "autoHash",
  "hashInterval",
  "maxHistorySize",
  "turnClock",
] as const;

// --- 2. 汎用エンジン本体 ---
export class UniversalEngine<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
  TOptions = Record<string, unknown> & UniversalEngineOptions,
> implements IGameEngine<TState, TAction> {
  private state: TState & InternalGameState;
  private rules: GameRuleset<TState, TAction, TOptions>;
  public history: TAction[] = [];
  public readonly options: TOptions;
  private initialState: TState;
  private stateHashes: string[] = [];
  private cloneStrategy: CloneStrategy<TState>;

  private snapshotState?: TState;
  private snapshotVersion: number = 0;
  private engineOptions: UniversalEngineOptions;

  constructor(
    rules: GameRuleset<TState, TAction, TOptions>,
    options: TOptions,
    cloneStrategy: CloneStrategy<TState> = new StructuredCloneStrategy(),
  ) {
    this.rules = rules;
    this.options = options;
    this.cloneStrategy = cloneStrategy;
    this.engineOptions = options as unknown as UniversalEngineOptions;

    const opt = options as Record<string, unknown>;
    // 1. RNGの準備
    //    シードが指定されなければ自動生成する。これによりエンジンは常に決定論的な RNG を持ち、
    //    シードは状態（prngConfig / prngSecret）に記録されるので、後から同じ展開を再現できる。
    //    ルールセットは rng を必須として扱ってよい（Math.random は使わない）。
    const clientSeed = typeof opt.clientSeed === "string" ? opt.clientSeed : generateRandomSeed();
    // サーバーシードがない場合はランダム生成（通常時）、ある場合はそれを使用（テスト・再現時）
    const serverSeed = typeof opt.serverSeed === "string" ? opt.serverSeed : generateRandomSeed();
    const rng = new ProvablyFairRNG(serverSeed, clientSeed, 0);

    // 2. 初期状態の生成
    this.state = this.rules.getInitialState(options, rng);

    // 3. PRNG設定を状態に反映
    this.state.prngConfig = {
      serverSeedHash: sha256(serverSeed),
      clientSeed,
      nonce: 0,
    };
    this.state.prngSecret = serverSeed;

    // nonceを同期（getInitialState内で乱数が使われた場合）
    this.updateStateNonce(rng);

    if (this.state.version === undefined) {
      this.state.version = 0;
    }

    // 4. 部屋の持ち時間（締切は開始してから引く）
    const clock = this.engineOptions.turnClock;
    if (clock) {
      if (!Number.isFinite(clock.limitMs) || clock.limitMs <= 0) {
        throw new Error(`[UniversalEngine] turnClock.limitMs must be positive: ${clock.limitMs}`);
      }
      this.state.turnClock = {
        limitMs: clock.limitMs,
        ...(clock.async ? { async: true } : {}),
      };
    }

    // 初期状態をディープコピーして保存
    this.initialState = this.cloneStrategy.clone(this.state);

    // 初期状態のハッシュを記録
    this.stateHashes.push(calculateStateHash(this.state));
  }

  /**
   * Provably Fair PRNGをセットアップする（サーバー側で途中から初期化する場合などに使用）
   */
  public setupPRNG(clientSeed: string, serverSeed?: string): void {
    const sSeed = serverSeed || generateRandomSeed();
    const serverSeedHash = sha256(sSeed);

    this.state.prngConfig = {
      serverSeedHash,
      clientSeed,
      nonce: 0,
    };

    // サーバーシードは Secret として保存
    this.state.prngSecret = sSeed;
  }

  /**
   * source（通常は dispatch 中に組み立てているドラフト state）の prngConfig / prngSecret から
   * RNG インスタンスを作る。dispatch 内でこの直前に clientSeed を合成し終えている場合、
   * その結果を確実に拾えるよう、確定済みの this.state ではなく明示的に source を受け取る
   */
  private createRNGInstance(source: TState & InternalGameState): IGameRNG | undefined {
    const secret = source.prngSecret;
    if (source.prngConfig && secret) {
      return new ProvablyFairRNG(secret, source.prngConfig.clientSeed, source.prngConfig.nonce);
    }
    return undefined;
  }

  /**
   * WAITING → PLAYING に遷移する瞬間に、JOIN 時に蓄積された各プレイヤーの clientSeed 貢献を
   * 決定的に合成して確定する（combineClientSeedOnStart が有効なときだけ）。一度きり
   */
  private finalizeClientSeed(state: TState & InternalGameState): void {
    if (!this.engineOptions.combineClientSeedOnStart) return;
    if (!state.prngConfig || state.prngConfig.finalized) return;
    const contributions = state.prngConfig.contributions ?? {};
    state.prngConfig = {
      ...state.prngConfig,
      clientSeed: combineClientSeed(state.prngConfig.clientSeed, contributions),
      contributions,
      finalized: true,
    };
  }

  private updateStateNonce(rng: IGameRNG): void {
    if (this.state.prngConfig && rng instanceof ProvablyFairRNG) {
      this.state = {
        ...this.state,
        prngConfig: {
          ...this.state.prngConfig,
          nonce: rng.getNonce(),
        },
      };
    }
  }

  /**
   * DBなどから取得した外部の状態をエンジンにセットする
   * @param savedState 保存されていた状態
   * @param replay 任意：保存されていたアクション履歴、または getReplayData() で取り出したリプレイ情報一式。
   *   履歴だけを渡した場合、初期状態やハッシュ履歴はこのエンジン生成時のものが残るので
   *   getGameRecord() は不完全になる。インスタンスを跨いで復元するときはリプレイ情報一式を渡すこと。
   */
  public loadState(
    savedState: TState,
    replay: TAction[] | EngineReplayData<TState, TAction> = [],
  ): void {
    this.state = savedState;

    // バージョンが不明な場合は 0 とみなす
    if (this.state.version === undefined) {
      this.state.version = 0;
    }

    if (Array.isArray(replay)) {
      this.history = replay;
      // スナップショットがあれば同期させる
      this.snapshotVersion = this.state.version - this.history.length;
      return;
    }

    this.initialState = replay.initialState;
    this.history = replay.history;
    this.stateHashes = replay.stateHashes;
    this.snapshotState = replay.snapshotState;
    this.snapshotVersion = replay.snapshotVersion;
  }

  /**
   * getGameRecord() に必要な内部情報を取り出す（state と一緒に永続化するため）。
   * 復元は loadState(state, replayData)。
   */
  public getReplayData(): EngineReplayData<TState, TAction> {
    return {
      initialState: this.initialState,
      history: [...this.history],
      stateHashes: [...this.stateHashes],
      snapshotState: this.snapshotState,
      snapshotVersion: this.snapshotVersion,
    };
  }

  /**
   * 手動で状態ハッシュを計算し、現在の状態にセットする
   */
  public computeHash(): string {
    const hash = calculateStateHash(this.state);
    // 状態は凍結されていることがある（reduce の戻り値）ので、書き換えずに作り直す
    this.state = { ...this.state, hash };
    this.stateHashes.push(hash);
    return hash;
  }

  /**
   * 現在の状態をスナップショットとして保存し、古い履歴をパージする準備をする
   */
  public takeSnapshot(): void {
    this.snapshotState = this.cloneStrategy.clone(this.state);
    this.snapshotVersion = this.state.version ?? 0;
    // メモリ解放のために履歴とハッシュ履歴をクリア
    this.history = [];
    this.stateHashes = [calculateStateHash(this.state)]; // スナップショット時点のハッシュから再開
  }

  /**
   * 外部（リポジトリ等）への保存が完了した後に、蓄積された履歴をクリアする
   */
  public flushHistory(): void {
    const currentVersion = this.state.version ?? 0;
    // スナップショットが未取得なら現時点の状態をスナップショットとする
    if (this.snapshotVersion < currentVersion) {
      this.takeSnapshot();
    }
  }

  public getState(): TState {
    return this.state;
  }

  /**
   * 隠匿情報（相手の手札や裏向きのカード）など、
   * 特定のプレイヤーに送信するべきではない情報をマスクした状態を返す
   * @param playerId マスク処理の対象となるプレイヤーID
   */
  public getMaskedState(playerId: string): TState {
    // 1. Secret 型を用いた自動マスク処理
    let maskedState = this.autoMask(this.state, playerId) as TState;

    // 2. 既存のルールセット固有のマスク処理があれば適用 (互換性維持)
    if (this.rules.maskState) {
      maskedState = this.rules.maskState(maskedState, playerId);
    }

    // 3. サーバーシードは誰にも渡さない（clientSeed / nonce と合わせると以後の乱数が全て予測できる）。
    //    終局後の開示は getGameRecord().finalServerSeed で行う
    delete (maskedState as InternalGameState).prngSecret;
    return maskedState;
  }

  /**
   * 現在の局面で action が指せない理由（ルールセットの explainInvalidAction）。
   * ルールセットが理由を持たなければ undefined
   */
  public explainInvalidAction(action: TAction): ActionRejection | undefined {
    return this.rules.explainInvalidAction?.(this.state, action);
  }

  /**
   * playerId から見えない情報（閲覧権限の無い Secret）が今の状態にあるか。
   * false なら getMaskedState(playerId) と getState() の情報量は同じ（AI に完全な状態を渡してよい）
   */
  public hasHiddenInformationFor(playerId: string): boolean {
    if (this.rules.maskState) return true;
    const visit = (obj: unknown): boolean => {
      if (obj === null || typeof obj !== "object") return false;
      if (isSecret(obj)) {
        const visible = obj.visibleTo.includes("*") || obj.visibleTo.includes(playerId);
        return !visible || visit(obj.value);
      }
      if (Array.isArray(obj)) return obj.some(visit);
      return Object.values(obj as Record<string, unknown>).some(visit);
    };
    return visit(this.state);
  }

  /**
   * 配信メタとして閲覧者へ渡すアクションを返す。
   * ルールセットが maskAction を持たなければそのまま、行動した本人にもそのまま。
   * null はそのアクションを配信しないことを表す
   * @param action 現在の状態を生んだアクション
   * @param viewerId 閲覧者（プレイヤー ID または "SPECTATOR"）
   */
  public getMaskedAction(action: TAction, viewerId: string): TAction | null {
    if (!this.rules.maskAction || action.playerId === viewerId) return action;
    return this.rules.maskAction(this.state, action, viewerId);
  }

  /**
   * オブジェクト内を再帰的に走査し、Secret型を見つけたら閲覧権限に応じてマスクする
   */
  private autoMask(obj: unknown, playerId: string): unknown {
    if (obj === null || typeof obj !== "object") {
      return obj;
    }

    // Secret型の処理
    if (isSecret(obj)) {
      const isVisible = obj.visibleTo.includes("*") || obj.visibleTo.includes(playerId);
      if (isVisible) {
        // 閲覧権限がある場合は中身を展開（再帰的にさらにマスクが必要か確認）
        return this.autoMask(obj.value, playerId);
      } else {
        // 権限がない場合はマスク値（デフォルト "?"）を返す
        return obj.maskedValue !== undefined ? obj.maskedValue : "?";
      }
    }

    // 配列の処理
    if (Array.isArray(obj)) {
      return obj.map((item) => this.autoMask(item, playerId));
    }

    // Record<string, unknown> として安全に処理
    const result: Record<string, unknown> = {};
    const record = obj as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      result[key] = this.autoMask(record[key], playerId);
    }
    return result;
  }

  // クライアントからの通信を受け取る汎用エンドポイント
  // 組み込みアクション（JOIN / START / TIMEOUT / LEAVE）はルールセットの TAction に含まれていなくても受け付ける
  // （options.builtin が true のとき。クライアント由来のアクションは false で呼ぶこと）
  public dispatch(input: TAction | BuiltinAction, options: DispatchOptions = {}): boolean {
    const builtin = options.builtin ?? true;
    // 組み込みアクションもルールセットに渡す（受け付けないルールセットは isValidAction で false を返す）
    const action = input as TAction;
    const base = this.cloneStrategy.clone(this.state);

    // 0. 組み込みアクション（着席・開始・離席）
    //    ルールセットに依存しない共通処理。ここを通すことで history / version / hash に記録され、
    //    リプレイで着席から完全に再現できる。
    //    - JOIN : state.players の空席（slot 指定があればその席）に着席させる。
    //             その上でルールセットが JOIN を受け付ければルールセットの reduce も実行する。
    //             誰かが着席済みの対局中（PLAYING）への着席は、ルールセットが JOIN を受け付ける場合だけ許す
    //             （途中参加で空席に第三者が座れないように。CyberStrike の CPU 交代のような設計は残す。
    //             初期状態から PLAYING で誰も座っていないパズル等への最初の着席は通す）
    //    - START: ルールセットが START を受け付けなければ status を PLAYING にする
    //    - LEAVE: 開始前・終局後は席を空けるだけ。対局中は敗北として扱う（下記）
    let builtinApplied = false;
    if (builtin && action.type === "JOIN" && action.playerId) {
      const inProgress = base.status === "PLAYING" && this.hasSeatedPlayers(base);
      builtinApplied = this.seatPlayer(base, action.playerId, (action as { slot?: string }).slot);
      if (builtinApplied && inProgress && !this.rules.isValidAction(base, action)) return false;

      // Provably Fair: 着席できたプレイヤーが clientSeed を提出していれば蓄積する
      // （combineClientSeedOnStart が有効なときだけ。START で全員分を合成する）
      const seed = (action as { clientSeed?: string }).clientSeed;
      if (
        builtinApplied &&
        this.engineOptions.combineClientSeedOnStart &&
        typeof seed === "string" &&
        seed.length > 0 &&
        base.prngConfig &&
        !base.prngConfig.finalized
      ) {
        base.prngConfig = {
          ...base.prngConfig,
          contributions: { ...base.prngConfig.contributions, [action.playerId]: seed },
        };
      }
    }

    //    LEAVE: 離席。対局中の離脱は敗北として、ルールセットの LEAVE → RESIGN → 強制終了 の順に解決する
    //    （負けそうになったら離脱してなかったことにする、を防ぐ）。離席はサーバーが行うものなので、
    //    クライアント由来なら受け付けない。履歴には LEAVE 自体が残り、リプレイでも同じ解決になる
    let leaveResolution: TAction | "FORFEIT" | null = null;
    if (action.type === "LEAVE") {
      if (!builtin || !action.playerId) return false;
      if (base.status === "PLAYING") {
        if (!this.isSeated(base, action.playerId)) return false;
        if (!this.rules.isValidAction(base, action))
          leaveResolution = this.resolveLeave(base, action);
      } else {
        if (!this.vacateSeat(base, action.playerId)) return false;
        builtinApplied = true;
      }
    }

    // 1. 合法手チェック
    let valid =
      leaveResolution !== null && leaveResolution !== "FORFEIT"
        ? true
        : this.rules.isValidAction(base, action);

    //    TIMEOUT: 制限時間切れ。ルールセットが自前で扱わなければ組み込みで解決する
    //    （getTimeoutAction → RESIGN → 強制終了）。履歴には TIMEOUT 自体が残り、リプレイでも同じ解決になる。
    //    締切はサーバー（deadlineSweeper）が発火させるものなので、クライアント由来なら受け付けない
    let timeoutResolution: TAction | "FORFEIT" | null = null;
    if (action.type === "TIMEOUT") {
      if (!builtin) return false;
      if (!this.isTimeoutDue(base, action)) return false;
      if (!valid) {
        timeoutResolution = this.resolveTimeout(base, action);
        valid = timeoutResolution !== "FORFEIT";
      }
    }

    if (!valid) {
      // 開始を自分で扱うルールセット（ownsStart）が受け付けない START は、組み込みでも開始しない
      if (
        builtin &&
        action.type === "START" &&
        base.status === "WAITING" &&
        !this.rules.ownsStart
      ) {
        base.status = "PLAYING";
        builtinApplied = true;
      } else if (timeoutResolution === "FORFEIT") {
        // 時間切れを解決する手段が無い: 手番の側の負けとして終了する
        base.status = "FINISHED";
        base.message = `${action.playerId} timed out`;
        base.activePlayers = [];
      } else if (leaveResolution === "FORFEIT") {
        // 離脱を解決する手段が無い: 離脱した側の負けとして終了する
        base.status = "FINISHED";
        base.message = `${action.playerId} left the game`;
        base.activePlayers = [];
      } else if (!builtinApplied) {
        return false;
      }
    }

    // Provably Fair: このdispatchでWAITING→PLAYINGに遷移するなら、ここで全員分のclientSeedを確定する。
    // ルールセットがSTARTを受け付けてreduceが呼ばれるケースでも、上の組み込みフォールバックで
    // base.statusを直接PLAYINGにするケースでも、this.state.statusはまだ更新前のWAITINGのまま
    if (action.type === "START" && this.state.status === "WAITING") {
      this.finalizeClientSeed(base);
    }

    // RNGインスタンスの作成（合成後の値を確実に拾うため、確定済みthis.stateではなくbaseから作る）
    const rng = this.createRNGInstance(base);

    // 2. 状態の更新 (Reducerパターン: 副作用を持たせず新しい状態を生成)
    const prev = this.state;
    if (valid) {
      // 開発/テスト環境では、reduce内で状態が変更されないよう凍結する
      if (process.env.NODE_ENV !== "production") {
        deepFreeze(base);
      }
      const resolution = timeoutResolution ?? leaveResolution;
      const applied = resolution && resolution !== "FORFEIT" ? resolution : action;
      this.state = this.rules.reduce(base, applied, rng);
    } else {
      this.state = base;
    }

    // START を受け付けたのに WAITING のままなら開始扱いにする
    // （未知のアクションを素通しするルールセットや、status を持たない実装のため）
    if (
      builtin &&
      action.type === "START" &&
      this.state.status === "WAITING" &&
      !this.rules.ownsStart
    ) {
      this.state = { ...this.state, status: "PLAYING" };
      builtinApplied = true;
    }

    // RNG 設定はエンジンの管轄。ルールセットが状態を作り直して落としても引き継ぐ
    if (!this.state.prngConfig && prev.prngConfig) {
      this.state = { ...this.state, prngConfig: prev.prngConfig, prngSecret: prev.prngSecret };
    }

    // 開始直後（または進行中のゲームへの着席直後）に手番が未設定なら、合法手を持つプレイヤーを手番にする
    if ((action.type === "START" || builtinApplied) && this.state.status === "PLAYING") {
      this.ensureActivePlayers();
    }

    // 部屋の持ち時間: 手番が変わったら締切を引き直す（勝敗判定で終局したら下で取り除く）
    this.updateTurnClock(prev, action);

    // nonceを同期
    if (rng) {
      this.updateStateNonce(rng);
    }

    this.history.push(action);

    // 3. 勝敗判定（開始前の着席中には行わない）
    const winCheck =
      this.state.status === "WAITING"
        ? { isFinished: false }
        : this.rules.checkWinCondition(this.state);
    if (winCheck.isFinished) {
      // applyWinResult がある場合はルールセットに委任（スコア精算等）
      if (this.rules.applyWinResult) {
        this.state = this.rules.applyWinResult(this.state, winCheck);
      } else {
        // デフォルト: status と message だけ更新
        this.state = {
          ...this.state,
          status: "FINISHED",
          message: winCheck.message,
        };
      }
      console.log("Game Finished!", this.state.message);
    }
    if (this.state.status !== "PLAYING" && this.state.turnClock?.deadline !== undefined) {
      this.state = { ...this.state, turnClock: this.idleClock(this.state.turnClock) };
    }

    // 3.5 状態のバージョンをインクリメント
    //     reduce が受け取った（凍結済みの）状態をそのまま返すこともある（変化なしの手）ので、書き換えずに作り直す
    this.state = { ...this.state, version: (this.state.version ?? 0) + 1 };

    // 3.6 状態のハッシュを計算して記録
    const interval = this.engineOptions.hashInterval ?? 1;
    const shouldHash =
      (this.engineOptions.autoHash !== false && this.state.version! % interval === 0) ||
      this.state.status === "FINISHED";

    if (shouldHash) {
      this.computeHash();
    }

    if (
      this.engineOptions.maxHistorySize !== undefined &&
      this.history.length >= this.engineOptions.maxHistorySize
    ) {
      this.takeSnapshot();
    }

    return true;
  }

  /**
   * 現在のゲームセッションをGameRecord形式で出力する
   */
  public getGameRecord(gameId: string): GameRecord<TState, TAction> {
    return {
      gameId,
      initialState: this.initialState,
      actions: [...this.history],
      serverSeedHash: this.state.prngConfig?.serverSeedHash || "",
      clientSeed: this.state.prngConfig?.clientSeed || "",
      clientSeedContributions: this.state.prngConfig?.contributions,
      finalServerSeed: this.state.status === "FINISHED" ? this.state.prngSecret : undefined,
      stateHashes: [...this.stateHashes],
      snapshotState: this.snapshotState,
      snapshotVersion: this.snapshotVersion > 0 ? this.snapshotVersion : undefined,
    };
  }

  /**
   * 特定のプレイヤーが現在実行可能な合法手一覧を取得する機能（AIやUI補助用）
   */
  public getLegalActions(playerId: string): TAction[] {
    return this.rules.getLegalActions(this.state, playerId);
  }

  /**
   * クライアント由来のアクションの形を検証する（構造の検査 + ルールセットの `actionSchema`）。
   * サーバーは `dispatch` の前にこれを通し、返ってきた `action` を使う（`utils/validateClientAction.ts`）
   */
  public validateClientAction(input: unknown): ClientActionResult<TAction> {
    return validateClientAction(this.rules, input, this.state);
  }

  /**
   * TIMEOUT が有効か: 対局中で、締切が設定されていて、締切を過ぎた時刻で、手番のプレイヤーに対するもの。
   * 古いタイマーの誤爆（既に手が進んで手番が変わった等）はここで弾かれる
   */
  private isTimeoutDue(state: TState, action: TAction): boolean {
    if (state.status !== "PLAYING") return false;
    // ルールセットの締切（turnDeadline）と部屋の持ち時間（turnClock）の早い方
    const deadline = effectiveDeadline(state);
    if (deadline === undefined || action.timestamp === undefined) return false;
    if (action.timestamp < deadline) return false;
    return !!action.playerId && !!state.activePlayers?.includes(action.playerId);
  }

  /** 締切を持たない持ち時間（開始前・終局後）。引き直した回数は残す */
  private idleClock(clock: TurnClock): TurnClock {
    return {
      limitMs: clock.limitMs,
      ...(clock.async ? { async: true } : {}),
      ...(clock.sequence !== undefined ? { sequence: clock.sequence } : {}),
    };
  }

  /**
   * 部屋の持ち時間の締切を引き直す。新しく手番になったプレイヤーがいる（開始・手番の交代）か、
   * 時間切れを処理した後もそのプレイヤーの手番が続くなら `deadline = action.timestamp + limitMs`。同じプレイヤーが続けて指す間
   * （1 手番に複数の手、同時手番で誰かが指し終えた）は締切を延ばさない。
   * 締切は timestamp から決まるので、リプレイでも同じ値になる（timestamp の無いアクションでは引き直さない）
   */
  private updateTurnClock(prev: TState, action: TAction): void {
    // ルールセットが状態を作り直して落としても引き継ぐ（prngConfig と同じくエンジンの管轄）
    const clock = this.state.turnClock ?? prev.turnClock;
    if (!clock) return;
    if (this.state.status !== "PLAYING") {
      this.state = { ...this.state, turnClock: this.idleClock(clock) };
      return;
    }
    const before = prev.status === "PLAYING" ? (prev.activePlayers ?? []) : [];
    const newcomer = (this.state.activePlayers ?? []).some((p) => !before.includes(p));
    // 時間切れの処理の後もまだ手番に残っている人には、新しい持ち時間を渡す（同じ締切で何度も切れないように）。
    // 同時手番で他の人がまだ指していなければ、その人たちの締切は過ぎたまま（同じ掃除で続けて時間切れになる）
    const stillOnTurn =
      action.type === "TIMEOUT" &&
      !!action.playerId &&
      (this.state.activePlayers ?? []).includes(action.playerId);
    const restart = newcomer || stillOnTurn || clock.deadline === undefined;
    if (!restart || action.timestamp === undefined) {
      this.state = { ...this.state, turnClock: clock };
      return;
    }
    this.state = {
      ...this.state,
      turnClock: {
        ...this.idleClock(clock),
        deadline: action.timestamp + clock.limitMs,
        startedAt: action.timestamp,
        sequence: (clock.sequence ?? 0) + 1,
      },
    };
  }

  /** TIMEOUT を実際のアクションに解決する: getTimeoutAction → RESIGN → 強制終了 */
  private resolveTimeout(state: TState, action: TAction): TAction | "FORFEIT" {
    const playerId = action.playerId!;
    const stamp = (a: TAction): TAction => ({ ...a, playerId, timestamp: action.timestamp });
    const fromRules = this.rules.getTimeoutAction?.(state, playerId);
    if (fromRules) {
      const candidate = stamp(fromRules);
      if (this.rules.isValidAction(state, candidate)) return candidate;
    }
    const resign = stamp({ type: "RESIGN" } as TAction);
    if (this.rules.isValidAction(state, resign)) return resign;
    return "FORFEIT";
  }

  /**
   * LEAVE を実際のアクションに解決する: RESIGN → 強制終了。
   * ルールセットが LEAVE 自体を受け付ける場合は呼ばれない（そのまま reduce される）
   */
  private resolveLeave(state: TState, action: TAction): TAction | "FORFEIT" {
    const resign = {
      type: "RESIGN",
      playerId: action.playerId,
      timestamp: action.timestamp,
    } as TAction;
    if (this.rules.isValidAction(state, resign)) return resign;
    return "FORFEIT";
  }

  private isSeated(state: TState, playerId: string): boolean {
    return !!state.players && Object.values(state.players).includes(playerId);
  }

  private hasSeatedPlayers(state: TState): boolean {
    return !!state.players && Object.values(state.players).some((p) => p !== null);
  }

  /** 組み込み LEAVE（開始前・終局後）: 席を空ける。着席していなければ false */
  private vacateSeat(state: TState, playerId: string): boolean {
    if (!state.players) return false;
    const key = Object.keys(state.players).find((k) => state.players![k] === playerId);
    if (key === undefined) return false;
    state.players[key] = null;
    return true;
  }

  /**
   * 組み込み JOIN: 空席に着席させる。着席できた場合 true。
   * 既に着席済み・空席なし・指定席が埋まっている・players を持たないゲームでは false。
   * 対局中の着席を許すかは呼び出し側（dispatch）がルールセットに確認する。
   */
  private seatPlayer(state: TState, playerId: string, slot?: string): boolean {
    if (!state.players || state.status === "FINISHED") return false;
    if (Object.values(state.players).includes(playerId)) return false;
    const key =
      slot !== undefined
        ? state.players[slot] === null
          ? slot
          : undefined
        : Object.keys(state.players).find((k) => state.players![k] === null);
    if (key === undefined) return false;
    state.players[key] = playerId;
    return true;
  }

  /**
   * activePlayers が空なら、着席中で合法手を持つプレイヤーを手番にする（開始直後用）
   */
  private ensureActivePlayers(): void {
    if (this.state.activePlayers && this.state.activePlayers.length > 0) return;
    const seated = Object.values(this.state.players ?? {}).filter(
      (p): p is string => typeof p === "string",
    );
    const active = seated.filter((pid) => this.rules.getLegalActions(this.state, pid).length > 0);
    // reduce が返した状態は凍結されている可能性があるので、新しいオブジェクトにする
    if (active.length > 0) this.state = { ...this.state, activePlayers: active };
  }

  /**
   * 現在の状態の勝敗判定結果を返す。
   * status === "WAITING" の間は { isFinished: false } を返す。
   */
  public checkWinCondition(): GameResult {
    if (this.state.status === "WAITING") {
      return { isFinished: false };
    }
    return this.rules.checkWinCondition(this.state);
  }
}
