import { io, Socket } from "socket.io-client";
import type {
  INetworkClient,
  GameMetadata,
  ChatMessage,
  GameCreateOptions,
  StateUpdateMeta,
} from "@engine/shared/network/INetworkClient";
import { applyPatch } from "fast-json-patch";
import type { Operation } from "fast-json-patch";
import { calculateStateHash } from "@engine/shared";
import type { BaseGameState } from "@engine/shared";
import type { MessageParams } from "@engine/sdk";

/** 部屋の情報（サーバーの room-info） */
export interface RoomInfo {
  gameId: string;
  gameType: string;
  /** 部屋を作ったときのルールのバージョン */
  rulesVersion: string;
  /** AI・ボットの席の ID（ヒントを出せるか = 人間の相手がいないかの判定に使う） */
  botPlayerIds?: string[];
  /** プライベートの部屋か。そうなら PIN（部屋に入れた人に招待用に渡される） */
  private?: boolean;
  pin?: string;
}

/** join-game の条件 */
export interface JoinOptions {
  asSpectator?: boolean;
  clientSeed?: string;
  /** プライベートの部屋の PIN */
  pin?: string;
}

/** 部屋に入れなかった（プライベートの部屋。サーバーの join-denied） */
export interface JoinDeniedEvent {
  gameId: string;
  code: "PIN_REQUIRED" | "PIN_INVALID" | "RATE_LIMITED";
}

/**
 * 手を拒否した理由（サーバーの action-rejected）。scope が "game" なら `games.<type>.rejections.<code>`、
 * "engine" なら `help.rejections.<code>` の文言で出す。message は文言が無いときの英語
 */
export interface ActionRejectedEvent {
  gameId?: string;
  scope: "game" | "engine";
  code: string;
  params?: MessageParams;
  message: string;
}

/** ヒント（サーバーの hint）。version はヒントを考えた局面の state.version */
export interface HintEvent<TAction> {
  gameId: string;
  version: number;
  action: TAction;
}

export class SocketIoClient<TState extends BaseGameState, TAction> implements INetworkClient<
  TState,
  TAction
> {
  private socket: Socket;
  public gameId: string | null = null;
  /** join-game に付けたオプション（再接続時に同じ条件で入り直すために保持する） */
  private joinOptions: JoinOptions | undefined;
  private localState: TState | null = null;

  /** meta.action はその更新を生んだアクション（サーバーが同梱したときだけ。演出・効果音用） */
  public onStateUpdate: (state: TState, meta?: StateUpdateMeta) => void = () => {};
  public onError: (message: string) => void = () => {};
  public onMetadataUpdate: (metadata: GameMetadata) => void = () => {};
  public onChatMessage: (chat: ChatMessage) => void = () => {};
  /** 部屋に入ったときに届く部屋の情報（ルールの版）。state-update より先に届く */
  public onRoomInfo: (info: RoomInfo) => void = () => {};
  /** 部屋に入れなかった（プライベートの部屋で PIN が無い・違う） */
  public onJoinDenied: (event: JoinDeniedEvent) => void = () => {};
  /** 自分の手が拒否された（理由つき） */
  public onActionRejected: (event: ActionRejectedEvent) => void = () => {};
  /** 求めたヒントが届いた */
  public onHint: (event: HintEvent<TAction>) => void = () => {};
  /** ヒントを出せなかった（code は `help.hint_unavailable.<code>`） */
  public onHintUnavailable: (event: { gameId: string; code: string }) => void = () => {};
  /** クライアント時計 − サーバー時計（ms）。turnDeadline のカウントダウン補正用 */
  public clockSkew = 0;

  constructor(url: string, authToken?: string) {
    this.socket = io(url, {
      autoConnect: false,
      // HTTP long-polling を使わず最初から WebSocket で繋ぐ。
      // polling は 1 接続が複数の HTTP リクエストに分かれ、バックエンドが複数レプリカだと
      // 別のインスタンスに振り分けられて "Session ID unknown" で切断される（スティッキーセッションが要る）。
      // WebSocket は 1 本の TCP 接続なので、接続した 1 インスタンスに留まる
      transports: ["websocket"],
      auth: { token: authToken }, // JWTトークンをセット
    });

    // 接続・再接続のたびに部屋へ入り直す。
    // サーバー側のルーム所属はソケット単位なので、自動再接続で新しいソケットになると
    // join-game を送り直さない限り state-update / state-patch が届かなくなる。
    // 入り直すとサーバーがフル状態を送ってくるので、途中で取りこぼした更新もそれで追いつく
    this.socket.on("connect", () => {
      if (this.gameId) this.socket.emit("join-game", this.gameId, this.joinOptions);
    });

    // サーバー時刻（締切のカウントダウン補正用）
    this.socket.on("server-time", (serverTime: number) => {
      if (typeof serverTime === "number") this.clockSkew = Date.now() - serverTime;
    });

    // サーバーからのプッシュ通知イベント
    this.socket.on("state-update", (state: TState, meta?: StateUpdateMeta) => {
      this.localState = state;
      this.onStateUpdate(state, meta);
    });

    this.socket.on(
      "state-patch",
      (
        payload: {
          patch: Operation[];
          baseVersion: number;
          targetVersion: number;
          hash: string;
        } & StateUpdateMeta,
      ) => {
        if (!this.localState) {
          console.warn("[SocketIoClient] Received patch but no local state exists. Ignoring.");
          return;
        }

        const currentState = this.localState;
        if (currentState.version !== payload.baseVersion) {
          console.error(
            `[SocketIoClient] Version mismatch! local:${currentState.version}, base:${payload.baseVersion}. Requesting full sync.`,
          );
          this.socket.emit("request-full-state", { gameId: this.gameId });
          return;
        }

        // パッチを適用
        try {
          // localState を直接書き換える (fast-json-patch はインプレース更新も可能)
          const result = applyPatch(this.localState, payload.patch, false, false);
          const nextState = result.newDocument as TState;

          if (nextState) {
            nextState.version = payload.targetVersion;

            // ハッシュチェック
            const currentHash = calculateStateHash(nextState);
            if (currentHash !== payload.hash) {
              console.error(
                `[SocketIoClient] Hash mismatch after patch! target:${payload.hash}, local:${currentHash}. Requesting full sync.`,
              );
              this.socket.emit("request-full-state", { gameId: this.gameId });
              return;
            }

            this.localState = nextState;
            this.onStateUpdate(this.localState, { action: payload.action });
          }
        } catch (err) {
          console.error("[SocketIoClient] Failed to apply patch. Requesting full sync:", err);
          this.socket.emit("request-full-state", { gameId: this.gameId });
        }
      },
    );

    this.socket.on("room-info", (info: RoomInfo) => {
      this.onRoomInfo(info);
    });

    this.socket.on("join-denied", (event: JoinDeniedEvent) => {
      this.onJoinDenied(event);
    });

    this.socket.on("error-message", (msg: string) => {
      this.onError(msg);
    });

    this.socket.on("action-rejected", (event: ActionRejectedEvent) => {
      this.onActionRejected(event);
    });

    this.socket.on("hint", (event: HintEvent<TAction>) => {
      this.onHint(event);
    });

    this.socket.on("hint-unavailable", (event: { gameId: string; code: string }) => {
      this.onHintUnavailable(event);
    });

    this.socket.on("metadata-update", (meta: GameMetadata) => {
      this.onMetadataUpdate(meta);
    });

    this.socket.on("chat-message", (chat: ChatMessage) => {
      this.onChatMessage(chat);
    });

    this.socket.connect();
  }

  public async createGame(options?: GameCreateOptions): Promise<string> {
    // まず接続を確立する
    if (!this.socket.connected) {
      await this.connect("");
    }

    const gameType = options?.type ?? "reversi-3d";
    const gameOptions = options?.gameOptions ?? options?.options;

    return new Promise((resolve, reject) => {
      // サーバーに作成をリクエスト
      this.socket.emit("request-create-game", {
        type: gameType,
        options: gameOptions,
        ...(options?.private ? { private: true } : {}),
      });

      // 1回だけ返信を待つ。サーバーが作成を拒否したとき（ボットが選べない等）は error-message が返る
      const onCreated = (gameId: string) => {
        this.socket.off("error-message", onRejected);
        // 作成されたら自動的にその部屋に入る（ここで着席するので、作成者の seed もここで提出する）
        this.connect(
          gameId,
          options?.joinClientSeed ? { clientSeed: options.joinClientSeed } : undefined,
        );
        resolve(gameId);
      };
      const onRejected = (msg: string) => {
        this.socket.off("game-created", onCreated);
        reject(new Error(msg));
      };
      this.socket.once("game-created", onCreated);
      this.socket.once("error-message", onRejected);

      // タイムアウト処理（3秒待っても反応がなければ失敗）
      setTimeout(() => reject(new Error("Create game timeout")), 3000);
    });
  }

  public async connect(gameId: string, options?: JoinOptions): Promise<void> {
    if (gameId) {
      this.gameId = gameId;
      this.joinOptions = options;
    }
    return new Promise((resolve, reject) => {
      if (this.socket.connected) {
        if (gameId) this.socket.emit("join-game", gameId, options);
        resolve();
      } else {
        // join-game の送信はコンストラクタの "connect" ハンドラが行う（再接続時と共通）
        const onConnect = () => {
          this.socket.off("connect_error", onError);
          resolve();
        };
        const onError = (err: Error) => {
          this.socket.off("connect", onConnect);
          reject(err);
        };
        this.socket.once("connect", onConnect);
        this.socket.once("connect_error", onError);
        this.socket.connect();
      }
    });
  }

  public disconnect(): void {
    this.socket.disconnect();
  }

  public leaveGame(gameId: string): void {
    this.socket.emit("leave-game", gameId);
    // 退出した部屋に再接続時に入り直さないようにする
    if (this.gameId === gameId) {
      this.gameId = null;
      this.joinOptions = undefined;
    }
  }

  /** 手番のおすすめの手を求める（届くと onHint / onHintUnavailable） */
  public requestHint(): void {
    if (!this.gameId) return;
    this.socket.emit("request-hint", { gameId: this.gameId });
  }

  public sendAction(action: TAction): void {
    if (!this.gameId) return;
    // 汎用エンジンに合わせ、特定のゲームに依存しない汎用的なイベント名を使用
    this.socket.emit("dispatch-action", {
      gameId: this.gameId,
      action: action,
    });
  }

  public sendChat(message: string, channel: "public" | "private", recipientId?: string): void {
    if (!this.gameId) return;
    this.socket.emit("send-chat", {
      gameId: this.gameId,
      message,
      channel,
      recipientId,
    });
  }
}
