// packages/extension-builder/analyze.ts
//
// uge-ext analyze: 拡張機能をビルドし、ゲームを自動で何百局も対局させて、複雑さ・公平さ・戦略性を数で表す
// （本体は @engine/shared/analysis/gameAnalysis。開発サーバーの「解析」タブも同じものを使う）。
// options の 1 つのキーを振って値ごとに比べる（--sweep）と、ルールの数値の調整に使える。
// --json で報告をそのまま書き出す（1 局ごとの記録も入る。研究・外部の統計ツール向け）。
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import {
  analyzeGame,
  analyzeSweep,
  suggestSweepValues,
  type AnalysisConfig,
  type AnalysisNote,
  type AnalysisRunOptions,
  type GameAnalysisReport,
  type OutcomeStats,
  type SweepReport,
  type SweepSpec,
} from "@engine/shared/analysis/gameAnalysis";
import type { Distribution } from "@engine/shared/analysis/stats";
import { buildExtension, type BuildExtensionOptions } from "@engine/extension-builder/build";
import { loadServerExtensions } from "@engine/extension-builder/check";

export interface AnalyzeRequest {
  /** 解析するゲーム（type）。省くとバンドルの最初のゲーム */
  type?: string;
  config: AnalysisConfig;
  /** options の 1 つのキーを振る。values を省くと入力欄の部品（createOptions）から候補を作る */
  sweep?: { key: string; values?: unknown[] };
}

export type AnalyzeResult =
  | { kind: "single"; report: GameAnalysisReport }
  | { kind: "sweep"; report: SweepReport };

/** 読み込んだゲームの中から 1 つ解析する（開発サーバーと CLI で共通） */
export async function runAnalysis(
  extensions: readonly AnyGameExtension[],
  request: AnalyzeRequest,
  run: AnalysisRunOptions = {},
): Promise<AnalyzeResult> {
  const def = request.type ? extensions.find((e) => e.type === request.type) : extensions[0];
  if (!def) {
    throw new Error(
      `Unknown game "${request.type}" (games: ${extensions.map((e) => e.type).join(", ")})`,
    );
  }
  if (!request.sweep) {
    return { kind: "single", report: await analyzeGame(def, request.config, run) };
  }
  return {
    kind: "sweep",
    report: await analyzeSweep(def, request.config, resolveSweep(def, request.sweep), run),
  };
}

/** 振る値を決める（省いたら createOptions の部品から） */
export function resolveSweep(
  def: AnyGameExtension,
  sweep: { key: string; values?: unknown[] },
): SweepSpec {
  if (sweep.values && sweep.values.length > 0) return { key: sweep.key, values: sweep.values };
  const field = def.createOptions?.[sweep.key]?.field;
  if (!field) {
    const keys = Object.keys(def.createOptions ?? {});
    throw new Error(
      `"${sweep.key}" is not an option of ${def.type} with an input field; give the values ` +
        `(--sweep ${sweep.key}=a,b,c)${keys.length > 0 ? ` (options: ${keys.join(", ")})` : ""}`,
    );
  }
  const values = suggestSweepValues(field);
  if (values.length === 0) throw new Error(`Give the values to try for "${sweep.key}"`);
  return { key: sweep.key, values };
}

/** ビルドしてから解析する（uge-ext analyze） */
export async function analyzeExtension(
  options: BuildExtensionOptions,
  request: AnalyzeRequest,
  run: AnalysisRunOptions = {},
): Promise<AnalyzeResult> {
  const build = await buildExtension(options);
  return runAnalysis(await loadServerExtensions(build.outDir), request, run);
}

/** コマンドラインの値（JSON として読めればその値、読めなければ文字列） */
export function parseOptionValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// --- 人が読む形 ---

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const num = (v: number, digits = 1) =>
  Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(digits);
const pValue = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
const dist = (d: Distribution, digits = 1) =>
  d.n === 0
    ? "—"
    : `mean ${num(d.mean, digits)}  median ${num(d.median, digits)}  ` +
      `p10–p90 ${num(d.p10, digits)}–${num(d.p90, digits)}  max ${num(d.max, digits)}`;

/** 知らせの文（英語。開発サーバーの画面は自分の文言で出す） */
export function noteText(note: AnalysisNote): string {
  const p = note.params ?? {};
  switch (note.code) {
    case "OPTION_DROPPED":
      return `options that did not pass createOptions were dropped: ${p.keys}`;
    case "UNFINISHED":
      return `${p.games} game(s) did not finish within ${p.maxSteps} moves (raise --max-steps, or the rules may not end)`;
    case "STALLED":
      return `${p.games} game(s) stopped: ${p.detail}`;
    case "ERRORS":
      return `the rules threw in ${p.games} game(s): ${p.detail}`;
    case "SEAT_IMBALANCE_RANDOM":
      return `under random play the seats do not win equally (p = ${pValue(Number(p.p))}); check with --mirror whether it holds under good play`;
    case "SEAT_IMBALANCE_MIRROR":
      return `even when every seat plays MCTS the seats do not win equally (p = ${pValue(Number(p.p))})`;
    case "MANY_FORCED_MOVES":
      return `${pct(Number(p.rate))} of moves have only one legal action (little room to choose)`;
    case "LOW_SKILL":
      return `MCTS barely beats random play (gain ${num(Number(p.gain), 2)}): mostly luck, or too deep for the built-in MCTS`;
    case "SEARCH_FALLBACK_RANDOM":
      return "MCTS seats played randomly where information was hidden (the game has no determinizer), so skill is not measured";
    case "POSITIONS_CAPPED":
      return `stopped counting positions at ${num(Number(p.max))}`;
    case "POSITIONS_SATURATED":
      return `distinct positions stopped growing (${num(Number(p.distinct))}); the sample covers most positions random play reaches`;
    case "METRIC_ERROR":
      return `metric "${p.metric}" threw: ${p.detail}`;
  }
}

function outcomeLines(o: OutcomeStats): string[] {
  return [
    ...o.seats.map(
      (s) =>
        `   seat ${s.seat + 1}  ${pct(s.winRate).padStart(6)} [${pct(s.winRateCi[0])}–${pct(s.winRateCi[1])}]  score ${s.score.toFixed(2)}` +
        (s.payoff !== undefined ? `  payoff ${num(s.payoff, 2)}` : ""),
    ),
    `   draws   ${pct(o.drawRate)}${o.sharedWins > 0 ? `  shared wins ${o.sharedWins}` : ""}` +
      (o.seatBalance
        ? `  seat balance χ²=${o.seatBalance.stat.toFixed(1)} p=${pValue(o.seatBalance.p)}`
        : "") +
      (o.unfinished > 0 ? `  unfinished ${o.unfinished}` : ""),
  ];
}

function metricLines(metrics: Record<string, Distribution>): string[] {
  return Object.entries(metrics).map(([name, d]) => `   ${name.padEnd(12)} ${dist(d)}`);
}

/** 解析の報告を人が読む形にする */
export function formatAnalysis(r: GameAnalysisReport): string {
  const c = r.config;
  const lines = [
    `📊 ${r.type}@${r.version} — ${c.players} player(s), seed "${c.seed}", options ${JSON.stringify(c.options)}`,
    ` Complexity (${r.random.games} random games)`,
    `   length       ${dist(r.random.length)}`,
    `   branching    ${dist(r.random.branching)}  forced ${pct(r.random.forcedRate)}`,
    `   game tree    ~10^${r.random.gameTreeLog10.mean.toFixed(1)} move sequences along a game (Σ log10 branching)`,
    `   positions    ${num(r.random.positions.distinct)} distinct of ${num(r.random.positions.visited)} visited${r.random.positions.capped ? " (capped)" : ""}`,
    ...(r.random.hiddenInformationRate > 0
      ? [`   hidden info  ${pct(r.random.hiddenInformationRate)} of moves`]
      : []),
    `   speed        ${r.random.msPerMove.toFixed(3)} ms / move`,
    ` Fairness under random play`,
    ...outcomeLines(r.random.outcomes),
  ];
  if (r.skill) {
    lines.push(
      ` Skill (MCTS ×${c.mctsIterations} iterations in one seat vs random, ${r.skill.games} games)`,
      `   MCTS score ${r.skill.score.toFixed(2)} vs random ${r.skill.baseline.toFixed(2)} → gain ${r.skill.gain >= 0 ? "+" : ""}${r.skill.gain.toFixed(2)} [${r.skill.gainCi[0].toFixed(2)}, ${r.skill.gainCi[1].toFixed(2)}]`,
    );
  }
  if (r.mirror) {
    lines.push(
      ` Fairness under MCTS play (${r.mirror.games} games)`,
      ...outcomeLines(r.mirror.outcomes),
    );
  }
  if (r.choiceImpact && r.choiceImpact.decisions > 0) {
    lines.push(
      ` Choice impact (${r.choiceImpact.decisions} MCTS decisions)`,
      `   best − average move  ${dist(r.choiceImpact.impact, 2)}`,
      `   critical (≥ 0.10)    ${pct(r.choiceImpact.criticalRate)}`,
    );
  }
  const metrics = metricLines(r.random.metrics);
  if (metrics.length > 0) lines.push(" Metrics (random play)", ...metrics);
  if (r.notes.length > 0) {
    lines.push(
      " Notes",
      ...r.notes.map((n) => `   ${n.level === "warn" ? "⚠" : "ℹ"} ${noteText(n)}`),
    );
  }
  lines.push(` elapsed ${(r.elapsedMs / 1000).toFixed(1)} s`);
  return lines.join("\n");
}

/** スイープの報告を表にする */
export function formatSweep(s: SweepReport): string {
  const metricNames = [...new Set(s.entries.flatMap((e) => Object.keys(e.report.random.metrics)))];
  const hasSkill = s.entries.some((e) => e.report.skill);
  const hasMirror = s.entries.some((e) => e.report.mirror);
  const header = [
    s.key,
    "length",
    "branching",
    "tree",
    "seat1 win",
    "draw",
    "balance p",
    ...(hasSkill ? ["skill gain"] : []),
    ...(hasMirror ? ["MCTS seat1", "MCTS draw"] : []),
    ...metricNames,
  ];
  const rows = s.entries.map(({ value, report: r }) => [
    JSON.stringify(value),
    num(r.random.length.mean),
    num(r.random.branching.mean),
    `10^${r.random.gameTreeLog10.mean.toFixed(1)}`,
    pct(r.random.outcomes.seats[0]?.winRate ?? 0),
    pct(r.random.outcomes.drawRate),
    r.random.outcomes.seatBalance ? pValue(r.random.outcomes.seatBalance.p) : "—",
    ...(hasSkill ? [r.skill ? r.skill.gain.toFixed(2) : "—"] : []),
    ...(hasMirror
      ? [
          r.mirror ? pct(r.mirror.outcomes.seats[0]?.winRate ?? 0) : "—",
          r.mirror ? pct(r.mirror.outcomes.drawRate) : "—",
        ]
      : []),
    ...metricNames.map((m) => (r.random.metrics[m] ? num(r.random.metrics[m]!.mean, 2) : "—")),
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
  const line = (cells: string[]) => cells.map((cell, i) => cell.padEnd(widths[i]!)).join("  ");
  const notes = s.entries.flatMap(({ value, report }) =>
    report.notes
      .filter((n) => n.level === "warn")
      .map((n) => `   ⚠ ${s.key}=${JSON.stringify(value)}: ${noteText(n)}`),
  );
  return [
    `📊 ${s.type} — sweep over "${s.key}"`,
    line(header),
    line(widths.map((w) => "-".repeat(w))),
    ...rows.map(line),
    ...notes,
  ].join("\n");
}
