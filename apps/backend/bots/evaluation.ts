// apps/backend/bots/evaluation.ts
//
// 登録済みボットを評価器として使う（リプレイの解析）。
// - 評価を受け付けるボット（ServeBotRequest.accept_evaluations）の ServeBot ストリームへ、
//   BotTurn.evaluation_id 付きで局面を送る。ボットは指さずに SubmitEvaluation で手ごとの値を返す
// - ストリームは別のインスタンスにあるかもしれない: このインスタンスに無ければ依頼をクラスタに流し、
//   答えも（受け取ったインスタンスに依頼が無ければ）クラスタに流す。依頼を待つインスタンスが受け取る
// - 時間内に答えが無ければ失敗（ボットが落ちた・評価に対応していない）
// - 評価を受け付けるボットのオンライン印は、ボット自身の印とは別のキー（evaluatorPresenceKey）で持つ
import { randomUUID } from "crypto";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { MoveEvaluation } from "@engine/shared/ai/IAIPlayer";
import { aiTensorRegistry, gameRegistry } from "@engine/extension-host";
import { botRepo } from "@engine/backend/bots/botStore";
import { BOT_EVALUATION_TIMEOUT_MS } from "@engine/backend/config";
import {
  publishClusterEvent,
  type BotEvaluationRequest,
  type BotEvaluationResult,
} from "@engine/backend/network/io";
import { streamManager } from "@engine/backend/network/StreamManager";

export class BotEvaluationError extends Error {
  readonly code: "NO_ADAPTER" | "TIMEOUT" | "BOT_ERROR";
  constructor(code: BotEvaluationError["code"], message: string) {
    super(message);
    this.name = "BotEvaluationError";
    this.code = code;
  }
}

interface Pending {
  botId: string;
  resolve: (result: BotEvaluationResult) => void;
}
const pending = new Map<string, Pending>();

/** 評価を受け付けるボットのオンライン印のキー（botRepo のオンライン印をボットとは別の ID で使う） */
export const evaluatorPresenceKey = (botId: string) => `evaluator:${botId}`;

/** 渡したボットのうち、評価を受け付けて待ち受けているもの */
export async function filterOnlineEvaluators(botIds: string[]): Promise<Set<string>> {
  const online = await botRepo.filterOnline(botIds.map(evaluatorPresenceKey));
  return new Set(botIds.filter((id) => online.has(evaluatorPresenceKey(id))));
}

export interface BotEvaluationInput {
  botId: string;
  gameType: string;
  rulesVersion?: string;
  /** 評価する視点（局面で手番のプレイヤー） */
  playerId: string;
  /** マスクしていない局面（観測テンソル・行動 ID の変換に使う。実対局のボットの手番と同じ） */
  state: BaseGameState;
  /** playerId 視点でマスクした局面（ボットに渡す） */
  maskedState: BaseGameState;
  timeoutMs?: number;
}

/**
 * 登録済みボットに局面を評価させ、合法手ごとの評価を返す。ボットが答えなかった手は visits 0。
 * 時間切れ・ボットのエラーは BotEvaluationError
 */
export async function requestBotEvaluation(input: BotEvaluationInput): Promise<MoveEvaluation[]> {
  const { botId, gameType, playerId, state } = input;
  const adapter =
    gameRegistry.resolveDefinition(gameType, input.rulesVersion)?.tensorAdapter ??
    aiTensorRegistry.getAdapter(gameType);
  if (!adapter) throw new BotEvaluationError("NO_ADAPTER", `No tensor adapter for ${gameType}`);

  // 行動 ID → 合法手（ボットの答えを手に戻す。実対局の SubmitTurn と同じくアダプタで復元する）
  const byId = new Map<number, BaseGameAction>();
  for (const id of adapter.encodeLegalActions(state, playerId)) {
    byId.set(id, adapter.decodeAction(state, id, playerId));
  }
  const req: BotEvaluationRequest = {
    evaluationId: randomUUID(),
    botId,
    gameType,
    playerId,
    stateTensor: adapter.encodeState(state, playerId),
    legalActionIds: [...byId.keys()],
    stateJson: JSON.stringify(input.maskedState),
  };

  const result = await new Promise<BotEvaluationResult>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(req.evaluationId);
      reject(new BotEvaluationError("TIMEOUT", `Bot ${botId} did not answer the evaluation`));
    }, input.timeoutMs ?? BOT_EVALUATION_TIMEOUT_MS);
    timer.unref?.();
    pending.set(req.evaluationId, {
      botId,
      resolve: (r) => {
        clearTimeout(timer);
        pending.delete(req.evaluationId);
        resolve(r);
      },
    });
    // このインスタンスにストリームがあればそこへ、無ければストリームのあるインスタンスに転送してもらう
    if (!streamManager.notifyBotEvaluation(req)) publishClusterEvent("uge:bot-evaluate", req);
  });
  if (result.error) throw new BotEvaluationError("BOT_ERROR", result.error);

  const answered = new Map<number, { value: number; visits: number }>();
  result.actionIds.forEach((id, i) => {
    const value = result.values[i];
    if (!byId.has(id) || typeof value !== "number" || !Number.isFinite(value)) return;
    const visits = result.visits[i];
    answered.set(id, {
      value: Math.min(1, Math.max(0, value)),
      visits: typeof visits === "number" && visits > 0 ? visits : 1,
    });
  });
  return [...byId].map(([id, action]) => ({
    action,
    value: answered.get(id)?.value ?? 0,
    visits: answered.get(id)?.visits ?? 0,
  }));
}

/**
 * 評価の答えを、依頼を待っているこのインスタンスの呼び出しに渡す。待っていなければ false
 * （別のインスタンスが依頼した・時間切れの後に届いた）。答えたボットが依頼先と違えば捨てる
 */
export function receiveBotEvaluation(result: BotEvaluationResult): boolean {
  const waiting = pending.get(result.evaluationId);
  if (!waiting || waiting.botId !== result.botId) return false;
  waiting.resolve(result);
  return true;
}

/** SubmitEvaluation で届いた答え。このインスタンスが依頼していなければ、依頼したインスタンスへ流す */
export function submitBotEvaluation(result: BotEvaluationResult): void {
  if (!receiveBotEvaluation(result)) publishClusterEvent("uge:bot-evaluation-result", result);
}
