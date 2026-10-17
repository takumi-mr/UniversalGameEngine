// apps/backend/replays/analyze.ts
//
// リプレイの解析: 終局した記録の局面ごとに、手番のプレイヤーから見た全合法手の AI 評価を返す。
// - 局面はサーバーが記録から組み立てる（ReplayTree）。クライアントが送るのは「本線の何手目か + その先の分岐の手」だけ
// - AI にはその手番のプレイヤーから見える情報だけを渡す（見えない札は覗かない。決定化の無いゲームは評価できない）
// - 探索は Worker の MCTS（WorkerAIPlayer）。評価は「探索の根での手ごとの期待結果」で、強さの目安にすぎない
import { LEGACY_RULES_VERSION, type BaseGameAction, type BaseGameState } from "@engine/sdk";
import type { GameRecord } from "@engine/sdk";
import type { MoveEvaluation } from "@engine/shared/ai/IAIPlayer";
import { ReplayTree } from "@engine/shared/replay/ReplayTree";
import { WorkerAIPlayer } from "@engine/backend/ai/WorkerAIPlayer";
import { ANALYZE_THINK_TIME_MS } from "@engine/backend/config";
import { gameRegistry } from "@engine/extension-host";

export interface AnalyzePosition {
  /** 本線の何手目の後の局面か（0 = 開始前） */
  step: number;
  /** その局面から先に指した分岐の手（無ければ本線そのもの） */
  branch?: BaseGameAction[];
}

export type PositionAnalysis =
  | { ok: false; code: "BAD_POSITION" }
  | { ok: true; terminal: true }
  | { ok: true; terminal: false; supported: false; actor: string }
  | {
      ok: true;
      terminal: false;
      supported: true;
      actor: string;
      moves: MoveEvaluation[];
    };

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

/**
 * 記録に対応するルールで、positions を順に解析する。局面ごとの失敗は他の局面に影響しない。
 * 記録を再生できるルールが無ければ null
 */
export async function analyzePositions(
  record: GameRecord<BaseGameState, BaseGameAction>,
  positions: AnalyzePosition[],
  createPlayer: AnalyzePlayerFactory = workerPlayer,
): Promise<PositionAnalysis[] | null> {
  if (!record.gameType) return null;
  const version = record.rulesVersion ?? LEGACY_RULES_VERSION;
  const def = gameRegistry.resolveDefinition(record.gameType, version);
  if (!def) return null;

  const tree = new ReplayTree(def.ruleset, record);
  const players = new Map<string, Player>();
  try {
    const out: PositionAnalysis[] = [];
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
      const legal = tree.legalActions(id, actor);
      const view = tree.aiView(id, actor);
      let player = players.get(actor);
      if (!player) {
        player = createPlayer(actor, record.gameType, version);
        players.set(actor, player);
      }
      const moves = await player.analyzeMoves(view.state, legal, {
        hiddenInformation: view.hidden,
      });
      out.push(
        moves
          ? { ok: true, terminal: false, supported: true, actor, moves }
          : { ok: true, terminal: false, supported: false, actor },
      );
    }
    return out;
  } finally {
    for (const p of players.values()) p.reset?.();
  }
}
