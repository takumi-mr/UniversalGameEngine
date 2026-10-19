// apps/backend/store/sessionStore.ts
//
// セッション（対局）の管理。
//
// 真実の状態はリポジトリ（Redis / インメモリ）にある SessionRecord で、
// sessions Map はこのインスタンス内のキャッシュにすぎない。どのインスタンスも
//   withSession(gameId): ロック → キャッシュ（なければ復元） → ストアより古ければ再読込 → 処理 → commit（配信 + 保存）
// の手順で対局を進めるので、クライアントがどのインスタンスに接続していても同じ結果になる。
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import {
  type AnyGameDefinition,
  LEGACY_RULES_VERSION,
  type BaseGameAction,
  type BaseGameState,
  type ActionRejection,
  effectiveDeadline,
  isAsyncGame,
} from "@engine/sdk";
import { InMemoryDummyRepository } from "@engine/backend/infra/InMemoryDummyRepository";
import { HybridGameRepository } from "@engine/backend/infra/HybridGameRepository";
import { GenericGameServer } from "@engine/shared/network/GenericGameServer";
import type { StateUpdateMeta } from "@engine/shared/network/INetworkClient";
import { compare, type Operation } from "fast-json-patch";
import { calculateStateHash } from "@engine/shared";
import { streamManager } from "@engine/backend/network/StreamManager";
import type { IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import { gameRegistry } from "@engine/extension-host";
import type {
  IGameRepository,
  BotSpec,
  RoomAccess,
  SessionRecord,
} from "@engine/shared/stores/repository";
import { useInMemoryStore, REDIS_URL, MONGO_URL, REPLAY_FLUSH_SIZE } from "@engine/backend/config";
import { createBotPlayer } from "@engine/backend/ai/botFactory";
import { fetchLocalSockets, publishClusterEvent, getIoInstance } from "@engine/backend/network/io";
import { processSessionRatings } from "@engine/backend/rating/ratingService";
import { ensureGameType, onExtensionsUnloaded } from "@engine/backend/extensions/installedBundles";
import { sendTurnNotices, type TurnNotice } from "@engine/backend/asyncPlay/turnNotifier";
import { ASYNC_ROOM_TIMEOUT_MS } from "@engine/backend/config";
import {
  gameActions,
  gamesFinished,
  setSessionCounter,
} from "@engine/backend/observability/metrics";

export const normalizeGameType = (type: string) => type.toLowerCase().replace(/-/g, "_");

/**
 * サーバーが扱うエンジン / AI プレイヤー。
 * ゲームごとの State / Action 型はレジストリ（gameRegistry.getDefinition）で消えているので、
 * ここではエンジン共通の BaseGameState / BaseGameAction として扱う。
 */
export type SessionEngine = UniversalEngine<BaseGameState, BaseGameAction>;

/**
 * 手を拒否した理由（手を送った本人にだけ返す）。scope が "game" ならゲームの文言
 * （`games.<type>.rejections.<code>`）、"engine" ならホスト共通の文言（`help.rejections.<code>`）
 */
export interface DispatchRejection extends ActionRejection {
  scope: "game" | "engine";
}

export type DispatchResult = { ok: true } | { ok: false; rejection: DispatchRejection };

/**
 * メトリクスの着手の結果のラベル。ルールセットの理由（scope: "game"）はゲームが自由に決めるのでまとめる
 * （系列が増えすぎないように）
 */
const rejectionLabel = (rejection: DispatchRejection): string =>
  rejection.scope === "engine" ? `rejected:${rejection.code}` : "rejected:game";

const rejected = (scope: DispatchRejection["scope"], code: string): DispatchResult => ({
  ok: false,
  rejection: { scope, code },
});
export type SessionAIPlayer = IAIPlayer<BaseGameState, BaseGameAction>;

/**
 * 着席しているか。席の概念がないゲーム（`players` が無い / 空: Novel やサンドボックス）は誰でも操作できるので true。
 * ルールセットは playerId が着席済みである前提で `state.hands[playerId]` 等を引くことがある（Speed の PLAY は
 * 未着席だと TypeError）ので、観戦者の着手はルールセットに渡さない
 */
const canAct = (state: BaseGameState, playerId: string): boolean => {
  const seats = state.players ? Object.values(state.players) : [];
  return seats.length === 0 || seats.includes(playerId);
};

/** サーバー内部（internal）のアクション用の最小の検査。クライアント由来の値には validateClientAction を使う */
const isBaseAction = (input: unknown): input is BaseGameAction =>
  typeof input === "object" &&
  input !== null &&
  typeof (input as { type?: unknown }).type === "string";

/** broadcastLocal で targetId（プレイヤー / SPECTATOR）ごとに 1 回だけ用意する配信用データ */
interface PreparedState {
  targetId: string;
  /** マスク済み状態（version / hash 付与済み） */
  maskedState: BaseGameState;
  /** maskedState の JSON */
  json: string;
  /** クライアントが受け取る形（JSON 経由）の状態。lastSentState に共有で保持する */
  sent: BaseGameState;
  /** 基準バージョン → その版からの差分（同じ targetId のソケットで共有） */
  patches: Map<number, { patch: Operation[]; payload: string }>;
  /** この閲覧者に同梱するメタ（アクションはルールセットの maskAction で隠した後のもの） */
  meta: StateUpdateMeta;
}

export class SocketGameServer extends GenericGameServer<BaseGameState, BaseGameAction> {
  // ソケットごとに最後に送信した「マスク済み状態」を記録する（差分送信用。インスタンスローカル）
  private lastSentState: Map<string, BaseGameState> = new Map();

  // ゲームタイプ（正規化済み）
  public gameType: string;
  // 部屋を作ったときのルールのバージョン（GameDefinition.version）。部屋とリプレイ記録に残す
  public rulesVersion: string;

  // AI プレイヤー。bots が永続化される定義、aiPlayers はそこから生成した実行時オブジェクト
  public bots: BotSpec[] = [];
  public aiPlayers: Map<string, SessionAIPlayer> = new Map();
  private computingAIPlayers: Set<string> = new Set();

  // 終局時のリプレイ記録の追記が済んだか（重複追記を避けるためのフラグ）
  private isRecordSaved: boolean = false;
  // 終局時のレーティング更新が済んだか（重複適用を避けるためのフラグ）
  public isRatingProcessed: boolean = false;
  // 非同期対局で最後に通知した手番（同じ手番を二度知らせない。SessionRecord.turnNoticeKey）
  public turnNoticeKey?: string;
  // プライベートの部屋の入室の設定（PIN・作成者。SessionRecord.access、store/roomAccess.ts）。公開の部屋は undefined
  public access?: RoomAccess;

  /** 何手溜まったらリプレイ記録へ追記して履歴を切り詰めるか（テストで差し替え可能） */
  public static replayFlushSize = REPLAY_FLUSH_SIZE;

  constructor(roomId: string, engine: SessionEngine, gameType: string, rulesVersion?: string) {
    super(roomId, engine);
    this.gameType = normalizeGameType(gameType);
    this.rulesVersion =
      rulesVersion ?? gameRegistry.getDefinition(this.gameType)?.version ?? LEGACY_RULES_VERSION;
  }

  /** ボットを追加する（定義と実行時オブジェクトの両方） */
  public addBot(spec: BotSpec): SessionAIPlayer | null {
    const player = createBotPlayer(
      spec,
      this.roomId,
      this.gameType,
      this.engine,
      this.rulesVersion,
    );
    if (!player) return null;
    this.bots.push(spec);
    this.aiPlayers.set(spec.playerId, player);
    return player;
  }

  /** 永続化されたボット定義から実行時オブジェクトを作り直す（復元時） */
  public restoreBots(bots: BotSpec[]): void {
    this.bots = [];
    this.aiPlayers.clear();
    for (const spec of bots) this.addBot(spec);
  }

  public toRecord(): SessionRecord<BaseGameState> {
    return {
      type: this.gameType,
      state: this.engine.getState(),
      bots: this.bots,
      replay: this.engine.getReplayData(),
      isRatingProcessed: this.isRatingProcessed,
      rulesVersion: this.rulesVersion,
      ...(this.turnNoticeKey !== undefined ? { turnNoticeKey: this.turnNoticeKey } : {}),
      ...(this.access ? { access: this.access } : {}),
    };
  }

  /**
   * ストアの方が新しければエンジンの状態を差し替える。
   * 別インスタンスが対局を進めた後に、このインスタンスへアクションが届いたときのため。
   */
  public async refreshFromStore(): Promise<void> {
    const saved = await repo.loadSession(this.roomId);
    if (!saved) return;
    const localVersion = this.engine.getState().version ?? 0;
    const savedVersion = saved.state.version ?? 0;
    if (savedVersion !== localVersion) {
      this.engine.loadState(saved.state, saved.replay);
    }
    const savedBots = JSON.stringify(saved.bots ?? []);
    if (savedBots !== JSON.stringify(this.bots)) {
      this.restoreBots(saved.bots ?? []);
    }
    if (saved.isRatingProcessed !== undefined) {
      this.isRatingProcessed = saved.isRatingProcessed;
    }
    this.turnNoticeKey = saved.turnNoticeKey;
    this.access = saved.access;
  }

  /**
   * 非同期対局の通知: 新しい手番が始まっていれば手番の人（ボットを除く）に、終局していれば全プレイヤーに。
   * 知らせた手番を turnNoticeKey に記録する（保存の前に呼ぶ）
   */
  private collectTurnNotices(state: BaseGameState): TurnNotice[] {
    if (!isAsyncGame(state)) return [];
    const finished = state.status === "FINISHED";
    // 手番は締切を引き直した回数で区別する（同じミリ秒に手番が 2 回変わっても取りこぼさない）
    const sequence = state.turnClock?.sequence;
    const key = finished
      ? "finished"
      : state.status === "PLAYING" && sequence !== undefined
        ? `turn:${sequence}`
        : undefined;
    if (key === undefined || key === this.turnNoticeKey) return [];
    this.turnNoticeKey = key;

    const bots = new Set(this.bots.map((b) => b.playerId));
    const humans = (ids: Iterable<string | null>) =>
      [...new Set(ids)].filter((id): id is string => typeof id === "string" && !bots.has(id));
    const base = { gameId: this.roomId, gameType: this.gameType };
    if (finished) {
      return humans(Object.values(state.players ?? {})).map((userId) => ({
        ...base,
        kind: "finished",
        userId,
      }));
    }
    return humans(state.activePlayers ?? []).map((userId) => ({
      ...base,
      kind: "turn",
      userId,
      deadline: state.turnClock?.deadline,
    }));
  }

  /**
   * 配信してから保存する（write-behind）。エンジンを直接進めた後（JOIN / START / 離席など）は必ずこれを呼ぶ。
   * withSession の中で呼ぶこと（ロック外で呼ぶと他インスタンスの更新を上書きしうる）。
   *
   * このインスタンスのクライアントには保存を待たせずに配る。保存はロック内で完了させ、
   * 他インスタンスへの通知（ストアを読み直させる）は保存が終わってから行うので、
   * 「真実はストア」の契約は変わらない。
   *
   * @param action この更新を生んだアクション（dispatchAction が渡す）。状態と一緒にクライアントへ配られ、
   *   演出・効果音の判定に使われる。JOIN / START / 離席のように 1 回の commit に複数の dispatch が
   *   混ざり得る経路では渡さない（クライアント側は状態差分で拾う）
   */
  public async commit(action?: BaseGameAction): Promise<void> {
    const state = this.engine.getState();
    const finished = state.status === "FINISHED";

    // 1. まずこのインスタンスに接続しているクライアントへ配る
    this.broadcastLocal(undefined, action);

    // 2. 溜まった履歴をリプレイ記録へ追記し、メモリから切り詰める（セッション記録が手数に比例して肥大しないように）
    await this.persistReplay(finished);

    // 2.5 終局時のレーティング更新（未処理の場合に一度だけ実行）
    if (finished && !this.isRatingProcessed) {
      this.isRatingProcessed = true;
      gamesFinished.inc({ game_type: this.gameType });
      try {
        const result = this.engine.checkWinCondition();
        if (result.isFinished) {
          const ratingChanges = await processSessionRatings(this.gameType, state, result);
          if (ratingChanges.length > 0) {
            try {
              getIoInstance().to(this.roomId).emit("game-rating-updated", {
                gameType: this.gameType,
                changes: ratingChanges,
              });
            } catch {
              // Socket.IO 未初期化時（単体テスト等）は無視
            }
          }
        }
      } catch (err) {
        console.error(`[Rating] Failed to process ratings for ${this.roomId}:`, err);
      }
    }

    // 2.7 非同期対局の通知先（知らせた手番を記録に残すので、保存より前に決める）
    const notices = this.collectTurnNotices(state);

    // 3. 保存と締切予約（期限が来たら deadlineSweeper が TIMEOUT を dispatch する）。
    //    締切はルールセットの turnDeadline と部屋の持ち時間（turnClock）の早い方
    const deadline = effectiveDeadline(state);
    await Promise.all([
      repo.saveSession(this.roomId, this.toRecord(), finished),
      state.status === "PLAYING" && deadline !== undefined
        ? repo.scheduleDeadline(this.roomId, deadline)
        : repo.cancelDeadline(this.roomId),
      // 終局した非同期対局は、結果を見に来られるように長めに残してから掃除する（居れば消さない）
      finished && isAsyncGame(state)
        ? repo.scheduleCleanup(this.roomId, Date.now() + ASYNC_ROOM_TIMEOUT_MS)
        : Promise.resolve(),
    ]);

    // 4. 保存済みになったので他インスタンスへ知らせ、AI の手番があれば進める
    this.notifySaved(action);
    if (notices.length > 0) void sendTurnNotices(notices);
  }

  /**
   * エンジンに溜まった履歴をリプレイ記録（完全な履歴を持つ永続ログ）へ追記する。
   * 対局中は REPLAY_FLUSH_SIZE 手ごとに追記して、追記できた分はエンジン（＝セッション記録）から切り詰める。
   * 終局時は残りをすべて追記し、サーバーシードを開示する。
   * 追記に失敗しても対局は止めない。履歴はメモリ / セッション記録に残るので次の機会に再試行される
   * （記録済みの分はリポジトリ側が version で重複排除する）。
   */
  private async persistReplay(finished: boolean): Promise<void> {
    if (this.isRecordSaved) return;
    if (!finished && this.engine.history.length < SocketGameServer.replayFlushSize) return;

    const record = this.engine.getGameRecord(this.roomId);
    const fromVersion = (this.engine.getState().version ?? 0) - record.actions.length;
    try {
      await repo.appendGameRecord(this.roomId, {
        initialState: record.initialState,
        gameType: this.gameType,
        rulesVersion: this.rulesVersion,
        ...(this.access ? { private: true } : {}),
        serverSeedHash: record.serverSeedHash,
        clientSeed: record.clientSeed,
        fromVersion,
        actions: record.actions,
        stateHashes: record.stateHashes ?? [],
        finalServerSeed: record.finalServerSeed,
      });
    } catch (err) {
      console.error(`[Replay] Failed to append game record for ${this.roomId}:`, err);
      return;
    }

    if (finished) {
      this.isRecordSaved = true;
    } else {
      this.engine.flushHistory();
    }
  }

  /**
   * アクションを 1 手適用する。ロック → 最新化 → dispatch → 配信 → 保存 までを行う。
   * Socket.io / HTTP / gRPC / AI のすべての着手はここを通る。
   *
   * 組み込みアクション（JOIN / START のフォールバック / TIMEOUT）はここでは無効。
   * ルールセットの isValidAction が受け付けるアクションだけが適用されるので、
   * クライアントが着席前の部屋を開始させたり、途中の空席に座ったりはできない。
   * サーバー内部の処理（deadlineSweeper の TIMEOUT）だけが `internal: true` で呼ぶ。
   *
   * クライアントの送信値は型が保証されないので、構造の検査（プレーンな JSON・サイズ・深さ）と
   * ルールセットの `actionSchema` を通し、通った値（未知のキーを落としたもの）だけを適用する
   * （`UniversalEngine.validateClientAction`）。AI の着手も同じ経路なので、ルールセットの
   * getLegalActions がスキーマに合わない手を返せばここで落ちる。着席していないユーザー（観戦者）の着手も
   * ここで落とす（席のあるゲームのみ）。internal の TIMEOUT は組み込みなので対象外
   */
  public async dispatchAction(
    playerId: string,
    input: unknown,
    options: { internal?: boolean } = {},
  ): Promise<boolean> {
    return (await this.dispatchActionWithReason(playerId, input, options)).ok;
  }

  /**
   * dispatchAction と同じ。拒否したときは理由（手を送った本人に返すもの）も返す。
   * ルールセットが拒否した理由は explainInvalidAction（scope: "game"）、それ以外はエンジンの共通の理由
   */
  public async dispatchActionWithReason(
    playerId: string,
    input: unknown,
    options: { internal?: boolean } = {},
  ): Promise<DispatchResult> {
    if (options.internal && !isBaseAction(input)) return rejected("engine", "MALFORMED");

    return repo.withSessionLock(this.roomId, async (): Promise<DispatchResult> => {
      await this.refreshFromStore();
      // スキーマは現在の状態に依存し得る（メタ系のサブゲーム委譲）ので、最新化した後に検証する
      let action: BaseGameAction;
      if (options.internal) {
        action = input as BaseGameAction;
      } else {
        if (!canAct(this.engine.getState(), playerId)) {
          console.warn(
            `[dispatchAction] ${this.roomId}: rejected action from unseated ${playerId}`,
          );
          gameActions.inc({ game_type: this.gameType, result: "rejected:NOT_SEATED" });
          return rejected("engine", "NOT_SEATED");
        }
        const validated = this.engine.validateClientAction(input);
        if (!validated.ok) {
          console.warn(
            `[dispatchAction] ${this.roomId}: rejected action (${validated.reason}): ${validated.message}`,
          );
          gameActions.inc({ game_type: this.gameType, result: "rejected:MALFORMED" });
          return rejected("engine", "MALFORMED");
        }
        action = validated.action;
      }
      // セキュリティ: 送信元の playerId をアクションに強制付与（改ざん防止）
      action.playerId = playerId;
      action.timestamp = Date.now();
      const success = this.engine.dispatch(action, { builtin: options.internal === true });
      if (success) {
        gameActions.inc({ game_type: this.gameType, result: "applied" });
        await this.commit(action);
        return { ok: true };
      }
      const result = this.rejectionFor(action, playerId);
      if (!result.ok) {
        gameActions.inc({ game_type: this.gameType, result: rejectionLabel(result.rejection) });
      }
      return result;
    });
  }

  /** dispatch が拒否した手の理由。ルールセットの説明が無ければ、手番かどうかで共通の理由にする */
  private rejectionFor(action: BaseGameAction, playerId: string): DispatchResult {
    let reason: ActionRejection | undefined;
    try {
      reason = this.engine.explainInvalidAction(action);
    } catch (err) {
      // 説明が失敗しても拒否そのものは変わらない
      console.error(`[dispatchAction] ${this.roomId}: explainInvalidAction threw:`, err);
    }
    if (reason) return { ok: false, rejection: { scope: "game", ...reason } };
    const state = this.engine.getState();
    if (state.status !== "PLAYING") return rejected("engine", "NOT_PLAYING");
    if (state.activePlayers && !state.activePlayers.includes(playerId)) {
      return rejected("engine", "NOT_YOUR_TURN");
    }
    return rejected("engine", "INVALID");
  }

  /** @deprecated ロックと保存を伴わないので使わない。dispatchAction を使うこと */
  public override handleAction(_playerId: string, _action: BaseGameAction): boolean {
    throw new Error("SocketGameServer.handleAction is disabled; use dispatchAction()");
  }

  /**
   * 保存済みの状態を配信する。
   * このインスタンスに接続しているクライアントへ送り、他のインスタンスにはクラスタイベントで知らせる。
   */
  public override broadcastState(): void {
    this.broadcastLocal();
    this.notifySaved();
  }

  /** 保存が完了した後の後処理: 他インスタンスへの通知と AI の手番の自動実行 */
  private notifySaved(action?: BaseGameAction): void {
    publishClusterEvent("uge:state-changed", {
      gameId: this.roomId,
      version: this.engine.getState().version ?? 0,
      action,
    });
    // AI のターンであれば自動実行する（対局を進めたインスタンスだけが行う）
    this.checkAndExecuteAiTurns();
  }

  /**
   * このインスタンスに接続しているソケット・gRPC ストリームへ現在の状態を送る。
   * マスク・ハッシュ・シリアライズは配信先ごとではなく targetId（各プレイヤー / SPECTATOR）ごとに 1 回だけ行い、
   * 差分（パッチ）も同じ targetId・同じ基準バージョンなら使い回す（観戦者が多いときに効く）。
   * @param targetSocketId 指定するとそのソケットにだけフル状態を送る（再同期要求）
   * @param action この更新を生んだアクション。状態本体には入れず（hash・差分計算に影響するため）
   *   state-update の第 2 引数 / state-patch の action フィールドとして同梱する。
   *   部屋の全員（観戦者含む）に届くので、他人に見せてはいけない項目を持つアクションは
   *   ルールセットの maskAction で閲覧者ごとに隠す（engine.getMaskedAction）
   */
  public broadcastLocal(targetSocketId?: string, action?: BaseGameAction): void {
    const state = this.engine.getState();
    const version = state.version ?? 0;
    const players = state.players ? (Object.values(state.players).filter(Boolean) as string[]) : [];
    const isForceFull = !!targetSocketId;

    const prepared = new Map<string, PreparedState>();
    const prepare = (userId: string): PreparedState => {
      const targetId = players.includes(userId) ? userId : "SPECTATOR";
      let entry = prepared.get(targetId);
      if (!entry) {
        const maskedState = this.engine.getMaskedState(targetId);
        // version と hash を付与
        maskedState.version = version;
        maskedState.hash = calculateStateHash(maskedState);
        const json = JSON.stringify(maskedState);
        // 再同期（特定ソケットへのフル送信）は「どの手で進んだか」を伴わない
        const meta: StateUpdateMeta = {};
        if (!isForceFull && action) {
          const visible = this.engine.getMaskedAction(action, targetId);
          if (visible) meta.action = visible;
        }
        // 「最後に送った状態」はクライアントが受け取ったものと同じ（JSON を経由した）形で持つ。
        // 同じ targetId のソケットで共有するので変更しないこと
        entry = { targetId, maskedState, json, sent: JSON.parse(json), patches: new Map(), meta };
        prepared.set(targetId, entry);
      }
      return entry;
    };

    fetchLocalSockets(this.roomId)
      .then((sockets) => {
        for (const socket of sockets) {
          // targetSocketId が指定されている場合はそのソケットのみ処理、そうでなければ全員
          if (targetSocketId && socket.id !== targetSocketId) continue;

          const entry = prepare(socket.data.userId);
          const { maskedState, json: statePayload, meta } = entry;

          const socketId = socket.id;
          const previousState = this.lastSentState.get(socketId);

          // 強制フル更新でない場合、かつ以前の状態がある場合は差分を試みる
          if (
            !isForceFull &&
            previousState &&
            previousState.version !== undefined &&
            previousState.version < version
          ) {
            // 差分（パッチ）を生成（同じ基準バージョンのソケット同士では共有）
            let cached = entry.patches.get(previousState.version);
            if (!cached) {
              const patch = compare(previousState, maskedState);
              cached = { patch, payload: JSON.stringify(patch) };
              entry.patches.set(previousState.version, cached);
            }

            // パッチの方が明らかに小さい場合のみ差分送信
            if (cached.patch.length > 0 && cached.payload.length < statePayload.length * 0.8) {
              socket.emit("server-time", Date.now());
              socket.emit("state-patch", {
                patch: cached.patch,
                baseVersion: previousState.version,
                targetVersion: version,
                hash: maskedState.hash,
                ...meta,
              });
              this.lastSentState.set(socketId, entry.sent);
              continue;
            }
          }

          // 初回送信、パッチの方が大きい場合、または強制フル更新の場合はフルデータを送信
          socket.emit("server-time", Date.now());
          socket.emit("state-update", maskedState, meta);
          this.lastSentState.set(socketId, entry.sent);
        }
      })
      .catch((err) => console.error("Broadcast error:", err));

    if (targetSocketId) return;

    // gRPC ストリームへの通知（ストリームはインスタンスローカル）
    streamManager.notify(this.roomId, (userId) => ({
      stateUpdate: {
        stateJson: prepare(userId).json,
        metadata: {
          playerCount: players.length,
          activePlayers: players,
        },
      },
    }));
  }

  private checkAndExecuteAiTurns() {
    const state = this.engine.getState();
    if (state.status !== "PLAYING") return;

    // 手番プレイヤーリストを取得。空の場合は「いずれかのAIに合法手があるか」をチェックして補足する
    const activePlayerIds = [...(state.activePlayers || [])];
    if (activePlayerIds.length === 0) {
      for (const [playerId] of this.aiPlayers) {
        if (this.engine.getLegalActions(playerId).length > 0) {
          activePlayerIds.push(playerId);
        }
      }
    }

    for (const playerId of activePlayerIds) {
      const aiPlayer = this.aiPlayers.get(playerId);
      if (aiPlayer && !this.computingAIPlayers.has(playerId)) {
        this.computingAIPlayers.add(playerId);

        const legalActions = this.engine.getLegalActions(playerId);
        if (legalActions.length === 0) {
          this.computingAIPlayers.delete(playerId);
          continue;
        }

        // AI には、その AI から見える情報だけを渡す（相手の手札・山札などを覗かせない）。
        // 見えない情報が無ければ完全な状態と情報量は同じなので、ルールの reduce がそのまま使える完全な状態を渡す
        const { view, hiddenInformation } = this.getAiView(playerId);
        aiPlayer
          .computeNextMove(view, legalActions, { hiddenInformation })
          .then(async (action) => {
            this.computingAIPlayers.delete(playerId);
            if (!action) return;
            // dispatchAction がロック内で最新状態に対して合法性を検証するので、
            // 思考中に局面が進んでいれば単に拒否される
            await this.dispatchAction(playerId, action);
          })
          .catch((err) => {
            this.computingAIPlayers.delete(playerId);
            console.error(`[AI] Error computing move for player ${playerId}:`, err);
          });
      }
    }
  }

  /**
   * AI（playerId）に渡す局面。見えない情報があればその AI 視点でマスクした状態、無ければ完全な状態
   */
  public getAiView(playerId: string): { view: BaseGameState; hiddenInformation: boolean } {
    const hiddenInformation = this.engine.hasHiddenInformationFor(playerId);
    return {
      view: hiddenInformation ? this.engine.getMaskedState(playerId) : this.engine.getState(),
      hiddenInformation,
    };
  }

  /** AI が思考中かどうか（思考中はキャッシュを捨てない） */
  public isComputingAi(): boolean {
    return this.computingAIPlayers.size > 0;
  }

  /** インスタンスのキャッシュから外すときに、Worker などの資源を解放する */
  public dispose(): void {
    for (const player of this.aiPlayers.values()) {
      const resettable = player as { reset?: () => void };
      if (typeof resettable.reset === "function") resettable.reset();
    }
    this.aiPlayers.clear();
    this.lastSentState.clear();
  }

  public handleDisconnect(socketId: string): void {
    this.lastSentState.delete(socketId);
  }
}

export interface GameSession {
  server: SocketGameServer;
  type: string;
}

/** このインスタンスのセッションキャッシュ（真実はリポジトリ側） */
export const sessions = new Map<string, GameSession>();
setSessionCounter(() => sessions.size);

export const EMPTY_ROOM_TIMEOUT = 5 * 60 * 1000; // 5 minutes

// ★ 環境によってリポジトリの実装を切り替えるファクトリ関数
function createRepository(): IGameRepository<BaseGameState> {
  if (useInMemoryStore()) {
    console.log("🚀 Initializing repository in-memory (IN_MEMORY_STORE / test)");
    return new InMemoryDummyRepository();
  }

  console.log("🌍 Initializing repository in PRODUCTION_MODE (HybridGameRepository)");
  return new HybridGameRepository<BaseGameState>(REDIS_URL, MONGO_URL);
}

export const repo = createRepository();

/**
 * 新しいセッションを作る。エンジンを組み立てた後（ボット着席・自動開始など）に commit するのは呼び出し側。
 */
export function createSession<TState extends BaseGameState, TAction extends BaseGameAction>(
  gameId: string,
  engine: UniversalEngine<TState, TAction>,
  type: string,
  rulesVersion?: string,
) {
  // ゲームごとの型はここで消す（サーバーはどのゲームも共通の基底型で扱う）
  const server = new SocketGameServer(
    gameId,
    engine as unknown as SessionEngine,
    type,
    rulesVersion,
  );
  const session: GameSession = { server, type: server.gameType };
  sessions.set(gameId, session);
  return session;
}

/**
 * その部屋のルールの定義（部屋を作ったときのバージョンを動かせるもの）。
 * 拡張機能を更新しても、作成済みの部屋は作ったときの版の定義（テンソルアダプタ・人数など）を使う
 */
export function sessionDefinition(
  session: Pick<GameSession, "server">,
): AnyGameDefinition | undefined {
  return gameRegistry.resolveDefinition(session.server.gameType, session.server.rulesVersion);
}

/**
 * セッションをキャッシュから取得する。なければリポジトリから復元する。
 * どのインスタンスからでも同じ対局を扱えるようにするための入口。
 */
export async function ensureSession(gameId: string): Promise<GameSession | null> {
  const existing = sessions.get(gameId);
  if (existing) return existing;

  let saved: SessionRecord<BaseGameState> | null = null;
  try {
    saved = await repo.loadSession(gameId);
  } catch (err) {
    console.error(`[ensureSession] Failed to load session ${gameId} from storage:`, err);
  }
  if (!saved || !saved.type) return null;

  const type = normalizeGameType(saved.type);
  const rulesVersion = saved.rulesVersion ?? LEGACY_RULES_VERSION;
  // 部屋を作ったときのルールのバージョンを動かせる定義を使う（拡張機能を更新しても、古い版を残してあれば続けられる）。
  // 別のインスタンスでインストールされた拡張機能のゲームなら、ストアから読み込んでから復元する
  await ensureGameType(type, rulesVersion);
  const def = gameRegistry.resolveDefinition(type, rulesVersion);
  if (!def) {
    const installed = gameRegistry.getDefinition(type)?.version;
    console.warn(
      installed
        ? `[ensureSession] Game ${gameId} was created with ${type}@${rulesVersion}, ` +
            `which no installed version of ${type} (current ${installed}) can run; not restoring`
        : `[ensureSession] Unknown game type '${saved.type}' for game ${gameId}`,
    );
    return null;
  }

  // 復元中に別の経路で同じセッションが作られていたらそちらを使う
  const raced = sessions.get(gameId);
  if (raced) return raced;

  const engine = new UniversalEngine(def.ruleset, {});
  // replay（初期状態・履歴）も戻さないと、この後で終局したときのリプレイ記録が不完全になる
  engine.loadState(saved.state, saved.replay);
  const session = createSession(gameId, engine, type, rulesVersion);
  session.server.restoreBots(saved.bots ?? []);
  session.server.access = saved.access;
  console.log(`[ensureSession] Game ${gameId} restored from storage (type: ${type})`);
  return session;
}

/**
 * セッションをロックした上で最新状態にし、fn を実行する。
 * fn の中でエンジンを進めたら session.server.commit() を呼ぶこと。
 * セッションが存在しなければ fn は呼ばれず null を返す。
 */
export async function withSession<T>(
  gameId: string,
  fn: (session: GameSession) => Promise<T>,
): Promise<T | null> {
  return repo.withSessionLock(gameId, async () => {
    const session = await ensureSession(gameId);
    if (!session) return null;
    await session.server.refreshFromStore();
    return fn(session);
  });
}

/** セッションを削除する（ストア + このインスタンスのキャッシュ）。他インスタンスにも通知する */
export async function destroySession(gameId: string): Promise<void> {
  dropLocalSession(gameId);
  await repo.deleteSession(gameId);
  publishClusterEvent("uge:session-deleted", { gameId });
}

/** このインスタンスのキャッシュからだけ外す（ストアは触らない） */
export function dropLocalSession(gameId: string): void {
  const session = sessions.get(gameId);
  if (!session) return;
  sessions.delete(gameId);
  session.server.dispose();
}

// 拡張機能の版を止めて登録から外したら、そのゲームの部屋のキャッシュを捨てる（止めた版のルールで動き続けないように）。
// 状態はストアにあるので、次に触られたときに、その版を動かせる別の版があればそれで復元される（無ければ復元しない）
onExtensionsUnloaded((extensions) => {
  const types = new Set(extensions.map((e) => e.type));
  for (const [gameId, session] of sessions) {
    if (types.has(session.server.gameType)) dropLocalSession(gameId);
  }
});

/**
 * 別インスタンスが対局を進めたときの処理。
 * このインスタンスにそのルームのクライアント（ソケット / gRPC ストリーム）が居るなら
 * ストアから最新状態を読み込んで配信し直す。誰も居なければキャッシュだけ捨てる。
 * action は進めたインスタンスから届いた「その更新を生んだアクション」（あれば配信に同梱する）。
 */
export async function onRemoteStateChanged(gameId: string, action?: BaseGameAction): Promise<void> {
  const cached = sessions.get(gameId);
  const hasLocalSockets = (await fetchLocalSockets(gameId)).length > 0;
  const hasLocalStreams = streamManager.hasStreams(gameId);

  if (!hasLocalSockets && !hasLocalStreams) {
    // 誰も見ていないキャッシュは古くなるだけなので捨てる（次にアクセスされたら復元される）。
    // ただし AI が思考中なら、その着手が dispatchAction で処理されるまで残す
    if (cached && !cached.server.isComputingAi()) dropLocalSession(gameId);
    return;
  }

  const session = cached ?? (await ensureSession(gameId));
  if (!session) return;
  await session.server.refreshFromStore();
  session.server.broadcastLocal(undefined, action);
}
