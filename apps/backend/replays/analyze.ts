// apps/backend/replays/analyze.ts
//
// リプレイの解析: 終局した記録の局面ごとに、手番のプレイヤーから見た全合法手の AI 評価を返す。
// - 局面はサーバーが記録から組み立てる（ReplayTree）。クライアントが送るのは「本線の何手目か + その先の分岐の手」だけ
// - 評価器は差し替えられる（PositionEvaluator）:
//   - 内蔵（builtin）: Worker の MCTS / ISMCTS。その手番のプレイヤーから見える情報だけで読む
//     （見えない札は覗かない。決定化の無いゲームは評価できない）。強さの目安にすぎない
//   - 登録済みボット（bot:<id>）: 評価を受け付けるボット（AlphaZero / DQN の uge_rl.serve --evaluate など）に
//     実対局の手番と同じ形（観測テンソル・行動 ID・ボット視点の局面）で局面を渡し、手ごとの値を返してもらう
import { LEGACY_RULES_VERSION, type BaseGameAction, type BaseGameState } from "@engine/sdk";
import type { GameRecord } from "@engine/sdk";
import type { MoveEvaluation } from "@engine/shared/ai/IAIPlayer";
import { ReplayTree } from "@engine/shared/replay/ReplayTree";
import { WorkerAIPlayer } from "@engine/backend/ai/WorkerAIPlayer";
import { requestBotEvaluation } from "@engine/backend/bots/evaluation";
import { ANALYZE_THINK_TIME_MS } from "@engine/backend/config";
import { gameRegistry } from "@engine/extension-host";

export interface AnalyzePosition {
  /** 本線の何手目の後の局面か（0 = 開始前） */
  step: number;
  /** その局面から先に指した分岐の手（無ければ本線そのもの） */
  branch?: BaseGameAction[];
}

export type PositionAnalysis =
  | { ok: false; code: "BAD_POSITION" | "EVALUATOR_FAILED" }
  | { ok: true; terminal: true }
  | { ok: true; terminal: false; supported: false; actor: string }
  | {
      ok: true;
      terminal: false;
      supported: true;
      actor: string;
      moves: MoveEvaluation[];
    };

/** 評価器に渡す 1 局面 */
export interface EvaluationContext {
  gameType: string;
  rulesVersion: string;
  /** 手番のプレイヤー（評価する視点） */
  actor: string;
  /** マスクしていない局面 */
  state: BaseGameState;
  /** actor から見える局面（見えない情報があれば hidden: true でマスク済み） */
  view: BaseGameState;
  hidden: boolean;
  legal: BaseGameAction[];
}

/**
 * 局面の評価器。評価できない局面（このゲームでは読めない）なら null、
 * 評価器が答えなかった（ボットが落ちた・時間切れ）なら例外
 */
export interface PositionEvaluator {
  evaluate(ctx: EvaluationContext): Promise<MoveEvaluation[] | null>;
  close(): void;
}

type Player = Pick<WorkerAIPlayer, "analyzeMoves" | "reset">;
export type AnalyzePlayerFactory = (
  playerId: string,
  gameType: string,
  rulesVersion: string,
) => Player;

const workerPlayer: AnalyzePlayerFactory = (playerId, gameType, rulesVersion) =>
  new WorkerAIPlayer(playerId, gameType, "mcts", {
    rulesVersion,
    timeLimitMs: ANALYZE_THINK_TIME_MS,
  });

/** 内蔵の探索 AI の評価器（手番のプレイヤーごとに 1 つの Worker） */
export function builtinEvaluator(
  createPlayer: AnalyzePlayerFactory = workerPlayer,
): PositionEvaluator {
  const players = new Map<string, Player>();
  return {
    async evaluate(ctx) {
      let player = players.get(ctx.actor);
      if (!player) {
        player = createPlayer(ctx.actor, ctx.gameType, ctx.rulesVersion);
        players.set(ctx.actor, player);
      }
      return player.analyzeMoves(ctx.view, ctx.legal, { hiddenInformation: ctx.hidden });
    },
    close() {
      for (const p of players.values()) p.reset?.();
    },
  };
}

/** 登録済みボットの評価器 */
export function botEvaluator(
  botId: string,
  request: typeof requestBotEvaluation = requestBotEvaluation,
): PositionEvaluator {
  return {
    evaluate: (ctx) =>
      request({
        botId,
        gameType: ctx.gameType,
        rulesVersion: ctx.rulesVersion,
        playerId: ctx.actor,
        state: ctx.state,
        maskedState: ctx.view,
      }),
    close() {},
  };
}

/**
 * 記録に対応するルールで、positions を順に解析する。局面ごとの失敗は他の局面に影響しない。
 * 記録を再生できるルールが無ければ null
 */
export async function analyzePositions(
  record: GameRecord<BaseGameState, BaseGameAction>,
  positions: AnalyzePosition[],
  evaluator: PositionEvaluator = builtinEvaluator(),
): Promise<PositionAnalysis[] | null> {
  try {
    if (!record.gameType) return null;
    const version = record.rulesVersion ?? LEGACY_RULES_VERSION;
    const def = gameRegistry.resolveDefinition(record.gameType, version);
    if (!def) return null;

    const tree = new ReplayTree(def.ruleset, record);
    const out: PositionAnalysis[] = [];
    // 評価器が一度答えなかったら、残りの局面は試さない（落ちたボットを局面ごとに待ち続けない）
    let evaluatorFailed = false;
    for (const pos of positions) {
      let id = tree.mainline[pos.step];
      if (id === undefined) {
        out.push({ ok: false, code: "BAD_POSITION" });
        continue;
      }
      let valid = true;
      for (const action of pos.branch ?? []) {
        const res = tree.play(id, action);
        if (!res.ok || !res.node) {
          valid = false;
          break;
        }
        id = res.node.id;
      }
      if (!valid) {
        out.push({ ok: false, code: "BAD_POSITION" });
        continue;
      }

      const actor = tree.actors(id)[0];
      if (actor === undefined) {
        out.push({ ok: true, terminal: true });
        continue;
      }
      if (evaluatorFailed) {
        out.push({ ok: false, code: "EVALUATOR_FAILED" });
        continue;
      }
      const view = tree.aiView(id, actor);
      let moves: MoveEvaluation[] | null;
      try {
        moves = await evaluator.evaluate({
          gameType: record.gameType,
          rulesVersion: version,
          actor,
          state: tree.node(id).state,
          view: view.state,
          hidden: view.hidden,
          legal: tree.legalActions(id, actor),
        });
      } catch (err) {
        console.warn(`[Replay analyze] evaluator failed at step ${pos.step}:`, err);
        evaluatorFailed = true;
        out.push({ ok: false, code: "EVALUATOR_FAILED" });
        continue;
      }
      out.push(
        moves
          ? { ok: true, terminal: false, supported: true, actor, moves }
          : { ok: true, terminal: false, supported: false, actor },
      );
    }
    return out;
  } finally {
    evaluator.close();
  }
}
