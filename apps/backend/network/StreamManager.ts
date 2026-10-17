// apps/backend/network/StreamManager.ts
import * as grpc from "@grpc/grpc-js";
import { publishClusterEvent, type BotEvaluationRequest } from "@engine/backend/network/io";
import type { GameEvent } from "@engine/shared/network/generated/universal_game_engine/GameEvent";
import type { JoinGameRequest__Output } from "@engine/shared/network/generated/universal_game_engine/JoinGameRequest";
import type { WaitForTurnRequest__Output } from "@engine/shared/network/generated/universal_game_engine/WaitForTurnRequest";
import type { WaitForTurnResponse } from "@engine/shared/network/generated/universal_game_engine/WaitForTurnResponse";
import type { ServeBotRequest__Output } from "@engine/shared/network/generated/universal_game_engine/ServeBotRequest";
import type { BotTurn } from "@engine/shared/network/generated/universal_game_engine/BotTurn";

/** StreamEvents のサーバーストリーム（対局イベントの購読） */
type GrpcStream = grpc.ServerWritableStream<JoinGameRequest__Output, GameEvent>;
/** WaitForTurn のサーバーストリーム（gRPC ボットの手番待ち） */
type BotStream = grpc.ServerWritableStream<WaitForTurnRequest__Output, WaitForTurnResponse>;
/** ServeBot のサーバーストリーム（登録済みボットが全部屋の手番を受け取る） */
type ServeStream = grpc.ServerWritableStream<ServeBotRequest__Output, BotTurn>;

/** ボットへ送る手番データ */
export interface BotTurnPayload {
  gameId: string;
  gameType: string;
  playerId: string;
  botId?: string;
  stateTensor: number[];
  legalActionIds: number[];
  stateJson: string;
}

interface StreamInfo {
  userId: string;
  stream: GrpcStream;
}

class StreamManager {
  private activeStreams = new Map<string, Set<StreamInfo>>();

  // AI用待機ストリーム (gameId -> playerId -> stream)
  private botStreams = new Map<string, Map<string, BotStream>>();
  // 登録済みボットの ServeBot ストリーム (botId -> streams。同じボットが複数プロセスで待ち受けてもよい)
  private serveStreams = new Map<string, Set<ServeStream>>();
  // そのうち評価の依頼も受け付けるもの（ServeBotRequest.accept_evaluations）
  private evaluatorStreams = new WeakSet<ServeStream>();

  /**
   * ストリームを登録する
   */
  public addStream(gameId: string, userId: string, stream: GrpcStream) {
    if (!this.activeStreams.has(gameId)) {
      this.activeStreams.set(gameId, new Set());
    }
    this.activeStreams.get(gameId)!.add({ userId, stream });
  }

  /**
   * ストリームを解除する
   */
  public removeStream(gameId: string, stream: GrpcStream) {
    const streams = this.activeStreams.get(gameId);
    if (streams) {
      for (const info of streams) {
        if (info.stream === stream) {
          streams.delete(info);
          break;
        }
      }
      if (streams.size === 0) {
        this.activeStreams.delete(gameId);
      }
    }
  }

  /** このインスタンスに、そのゲームを購読しているストリームがあるか */
  public hasStreams(gameId: string): boolean {
    return (this.activeStreams.get(gameId)?.size ?? 0) > 0;
  }

  /**
   * ゲーム内の全gRPCストリームに通知を送る
   * eventGenerator は各ユーザーのIDを受け取り、そのユーザー向けにマスクされたイベントオブジェクトを返す
   */
  public notify(gameId: string, eventGenerator: (userId: string) => GameEvent) {
    const streams = this.activeStreams.get(gameId);
    if (streams) {
      for (const info of streams) {
        try {
          const event = eventGenerator(info.userId);
          info.stream.write(event);
        } catch (err) {
          console.error(
            `[StreamManager] Failed to write to stream for user ${info.userId} in game ${gameId}:`,
            err,
          );
        }
      }
    }
  }

  /**
   * 特定のイベント（チャットなど、全員共通のもの）を全gRPCストリームに通知する
   * @param filter 指定すると、閲覧者（ストリームのユーザー ID）がこれを満たすストリームにだけ送る（private チャット用）
   */
  public broadcast(gameId: string, event: GameEvent, filter?: (userId: string) => boolean) {
    const streams = this.activeStreams.get(gameId);
    if (streams) {
      for (const info of streams) {
        if (filter && !filter(info.userId)) continue;
        try {
          info.stream.write(event);
        } catch (err) {
          console.error(
            `[StreamManager] Failed to broadcast to stream for user ${info.userId} in game ${gameId}:`,
            err,
          );
        }
      }
    }
  }

  /**
   * AIボットのターン待ち受けストリームを登録する
   */
  public addBotStream(gameId: string, playerId: string, stream: BotStream) {
    if (!this.botStreams.has(gameId)) {
      this.botStreams.set(gameId, new Map());
    }
    this.botStreams.get(gameId)!.set(playerId, stream);
  }

  /**
   * AIボットのストリームを解除する
   */
  public removeBotStream(gameId: string, playerId: string) {
    const gameStreams = this.botStreams.get(gameId);
    if (gameStreams) {
      gameStreams.delete(playerId);
      if (gameStreams.size === 0) {
        this.botStreams.delete(gameId);
      }
    }
  }

  /** 登録済みボットの ServeBot ストリームを登録する */
  public addServeStream(
    botId: string,
    stream: ServeStream,
    options: { acceptEvaluations?: boolean } = {},
  ) {
    if (!this.serveStreams.has(botId)) this.serveStreams.set(botId, new Set());
    this.serveStreams.get(botId)!.add(stream);
    if (options.acceptEvaluations) this.evaluatorStreams.add(stream);
  }

  public removeServeStream(botId: string, stream: ServeStream) {
    const streams = this.serveStreams.get(botId);
    if (!streams) return;
    streams.delete(stream);
    if (streams.size === 0) this.serveStreams.delete(botId);
  }

  /**
   * gRPC ボットにターンが回ってきたことを通知する。
   * その席の WaitForTurn ストリームと、登録済みボットなら ServeBot ストリーム（このインスタンスにあるもの）へ送る
   */
  public notifyBotTurn(turn: BotTurnPayload) {
    const { gameId, gameType, playerId, botId, stateTensor, legalActionIds, stateJson } = turn;
    const stream = this.botStreams.get(gameId)?.get(playerId);
    if (stream) {
      try {
        stream.write({ stateTensor, legalActionIds, stateJson });
      } catch (err) {
        console.error(
          `[StreamManager] Failed to send turn data to bot ${playerId} in game ${gameId}:`,
          err,
        );
      }
    }
    if (!botId) return;
    for (const serve of this.serveStreams.get(botId) ?? []) {
      try {
        serve.write({ gameId, gameType, playerId, stateTensor, legalActionIds, stateJson });
      } catch (err) {
        console.error(
          `[StreamManager] Failed to send turn data to registered bot ${botId} (${gameId}/${playerId}):`,
          err,
        );
      }
    }
  }

  /**
   * 評価の依頼を、このインスタンスにある評価を受け付ける ServeBot ストリームの 1 本へ送る。
   * 送れたら true（同じボットが複数本張っていても 1 本だけに送り、同じ評価を何度も計算させない）
   */
  public notifyBotEvaluation(req: BotEvaluationRequest): boolean {
    for (const serve of this.serveStreams.get(req.botId) ?? []) {
      if (!this.evaluatorStreams.has(serve)) continue;
      try {
        serve.write({
          gameId: "",
          gameType: req.gameType,
          playerId: req.playerId,
          stateTensor: req.stateTensor,
          legalActionIds: req.legalActionIds,
          stateJson: req.stateJson,
          evaluationId: req.evaluationId,
        });
        return true;
      } catch (err) {
        console.error(`[StreamManager] Failed to send an evaluation to bot ${req.botId}:`, err);
      }
    }
    return false;
  }
}

export const streamManager = new StreamManager();

/**
 * gRPC ボットへ手番を通知する。ボットの待ち受けストリームは別のインスタンスに繋がっている
 * かもしれないので、ローカルに配った上でクラスタにも流す。
 */
export function notifyBotTurn(turn: BotTurnPayload): void {
  streamManager.notifyBotTurn(turn);
  publishClusterEvent("uge:bot-turn", turn);
}
