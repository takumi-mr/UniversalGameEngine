// packages/extension-builder/tournament.ts
//
// uge-ext tournament: 拡張機能をビルドし、AI（ランダム・探索の設定違いなど）を総当たりで対戦させて、
// AI × AI の利得の表・強さの並び（Elo）・メタゲームの均衡を出す（本体は @engine/shared/analysis/tournament）。
// 解析（uge-ext analyze）が「ルールの診断」なのに対し、こちらは「AI 群どうしの比較」。
// --json で報告をそのまま書き出す（表・組み合わせごとの結果が入る。研究・外部の統計ツール向け）。
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import {
  runTournament,
  type TournamentAgent,
  type TournamentConfig,
  type TournamentReport,
  type TournamentRunOptions,
} from "@engine/shared/analysis/tournament";
import { buildExtension, type BuildExtensionOptions } from "@engine/extension-builder/build";
import { loadServerExtensions } from "@engine/extension-builder/check";

export interface TournamentRequest {
  /** 総当たりするゲーム（type）。省くとバンドルの最初のゲーム */
  type?: string;
  config: Omit<TournamentConfig, "agents"> & { agents?: TournamentAgent[] };
}

/** AI を指定しなかったときの既定（ランダムと、浅い・深い探索） */
export const DEFAULT_AGENT_SPECS = ["random", "mcts:50", "mcts:400"] as const;

/**
 * コマンドラインの AI の書き方を AI にする。
 *   random / mcts / mcts:<反復回数> / minimax / minimax:<深さ>
 * 表に出す名前は書いたとおり（重複は拒否される）。
 */
export function parseAgentSpec(text: string): TournamentAgent {
  const [kind, argument] = text.split(":", 2) as [string, string | undefined];
  const number = (label: string): number | undefined => {
    if (argument === undefined) return undefined;
    const n = Number(argument);
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`"${text}": ${label} must be a positive integer`);
    }
    return n;
  };
  switch (kind) {
    case "random":
      if (argument !== undefined) throw new Error(`"${text}": random takes no argument`);
      return { id: text, agent: "random" };
    case "mcts":
      return { id: text, agent: { kind: "mcts", iterations: number("the iteration count") } };
    case "minimax":
      return { id: text, agent: { kind: "minimax", depth: number("the depth") } };
    default:
      throw new Error(`Unknown agent "${text}" (use random, mcts[:iterations] or minimax[:depth])`);
  }
}

/** 読み込んだゲームの中から 1 つを総当たりする */
export async function runTournamentRequest(
  extensions: readonly AnyGameExtension[],
  request: TournamentRequest,
  run: TournamentRunOptions = {},
): Promise<TournamentReport> {
  const def = request.type ? extensions.find((e) => e.type === request.type) : extensions[0];
  if (!def) {
    throw new Error(
      `Unknown game "${request.type}" (games: ${extensions.map((e) => e.type).join(", ")})`,
    );
  }
  const agents = request.config.agents?.length
    ? request.config.agents
    : DEFAULT_AGENT_SPECS.map(parseAgentSpec);
  return runTournament(def, { ...request.config, agents }, run);
}

/** ビルドしてから総当たりする（uge-ext tournament） */
export async function tournamentExtension(
  options: BuildExtensionOptions,
  request: TournamentRequest,
  run: TournamentRunOptions = {},
): Promise<TournamentReport> {
  const build = await buildExtension(options);
  return runTournamentRequest(await loadServerExtensions(build.outDir), request, run);
}

// --- 人が読む形 ---

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/** 総当たりの報告を人が読む形にする */
export function formatTournament(r: TournamentReport): string {
  const c = r.config;
  const lines = [
    `🏆 ${r.type}@${r.version} — ${c.players} player(s), ${c.agents.length} agents, seed "${c.seed}", options ${JSON.stringify(c.options)}`,
  ];
  const width = Math.max(5, ...c.agents.map((a) => a.length));
  const hasElo = r.standings.some((s) => s.elo !== null);
  lines.push(
    ` Standings (${hasElo ? "by Bradley–Terry Elo" : "by mean score"})`,
    `   ${"agent".padEnd(width)}  ${hasElo ? "Elo".padStart(6) + "  " : ""}score   games${hasElo ? "  nash" : ""}`,
    ...r.standings.map(
      (s) =>
        `   ${s.id.padEnd(width)}  ${hasElo ? (s.elo?.toFixed(0) ?? "").padStart(6) + "  " : ""}${s.meanScore.toFixed(3)}  ${String(s.games).padStart(5)}${hasElo ? "  " + pct(s.nash ?? 0).padStart(5) : ""}`,
    ),
  );
  if (r.scoreMatrix) {
    const cell = (v: number) => v.toFixed(2).padStart(5);
    lines.push(
      ` Score matrix (row's average score against column, 0–1: win 1 / draw 0.5 / loss 0, or the scaled payoff)`,
      `   ${"".padEnd(width)}  ${c.agents.map((_, j) => String(j + 1).padStart(5)).join("")}`,
      ...r.scoreMatrix.map(
        (row, i) =>
          `   ${c.agents[i]!.padEnd(width)}  ${row.map((v, j) => (i === j ? "    ·" : cell(v))).join("")}  (${i + 1})`,
      ),
    );
    lines.push(
      ` Pairings (${c.gamesPerPairing} games each, seats swapped)`,
      ...r.pairings.map(
        (p) =>
          `   ${p.a} vs ${p.b}: ${p.aWins}-${p.draws}-${p.bWins}  score ${p.aScore.toFixed(2)} [${p.aScoreCi[0].toFixed(2)}, ${p.aScoreCi[1].toFixed(2)}]` +
          (p.aPayoff !== undefined && p.bPayoff !== undefined
            ? `  payoff ${p.aPayoff.toFixed(2)} / ${p.bPayoff.toFixed(2)}`
            : "") +
          (p.unfinished > 0 ? `  unfinished ${p.unfinished}` : ""),
      ),
    );
  }
  if (r.firstSeatScore !== null) {
    // 先手の利点が無いときの平均得点（人数で割った値。2 人なら 0.5）
    const fair = 1 / c.players;
    lines.push(
      ` First seat   average score ${r.firstSeatScore.toFixed(3)} (${fair.toFixed(3)} = no first-seat advantage)`,
    );
  }
  const notes: string[] = [];
  if (r.zeroSum === false) {
    notes.push(
      "the table is not zero-sum (a pair's scores do not add up to 1), so the equilibrium is not computed; Elo still ranks the agents",
    );
  }
  if (r.nashExploitability !== null && r.nashExploitability > 0.05) {
    notes.push(
      `the equilibrium fit is loose (${r.nashExploitability.toFixed(3)}); the table is noisy or not zero-sum — raise --games`,
    );
  }
  if (r.unfinished > 0) notes.push(`${r.unfinished} game(s) did not finish (raise --max-steps?)`);
  if (r.problem) notes.push(`the rules stopped a game: ${r.problem}`);
  if (r.scoreMatrix) {
    notes.push(
      "scores run 0–1 (win 1 / draw 0.5 / loss 0, or the game's payoff scaled by its scoreRange); Elo and the equilibrium describe these agents against each other, not the game's value",
    );
  }
  if (notes.length > 0) lines.push(" Notes", ...notes.map((n) => `   ℹ ${n}`));
  lines.push(` elapsed ${(r.elapsedMs / 1000).toFixed(1)} s`);
  return lines.join("\n");
}
