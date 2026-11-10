// packages/shared/analysis/gameAnalysis.ts
//
// ゲームの解析: たくさん自動で対局させ、ゲームの複雑さ・公平さ・戦略性を数で表す
// （`uge-ext analyze` と開発サーバーの「解析」タブ。ルールの設定を振って比べる analyzeSweep も）。
//
// 3 つの段に分けて対局させる（後の 2 つは任意。内蔵の MCTS を使うので重い）:
//   1. random  — 全員がランダムに指す。手数・合法手の数（分岐）・訪れた局面・席ごとの勝率（ランダムに指したときの偏り）
//   2. skill   — 1 席だけ MCTS、残りはランダム（MCTS の席は対局ごとに回す）。ランダムより勝てる分 = 上手さが結果に効く度合い
//   3. mirror  — 全員が MCTS。上手な者どうしの席ごとの勝率・引き分け率
// MCTS の段では、各局面で探索した手ごとの評価から「最善手とランダムな手の差（選択の重さ）」も測る。
//
// 再現できること: ルールの乱数（エンジンのシード）・ランダムに指す手・手番の人の選び方・MCTS の探索の乱数を、
// すべて config.seed から決める。MCTS は思考時間でなく反復回数で打ち切るので、同じ config なら同じ報告になる。
//
// 手はエンジンにルールセットの手として渡す（組み込みのアクションは無効。サーバーの dispatchAction と同じ）。
// 手番の人が誰も指せず締切があれば、締切まで時計を進めて時間切れ（組み込みの TIMEOUT）にする（サーバーの締切処理と同じ）。
// 内蔵の AI と同じく、見えない情報があるときは MCTS にその人から見える状態だけを渡す（決定化が無ければランダムに指す）。
//
// 分かっている限界（報告を読むときの注意。画面と README にも書く）:
// - 局面の数は対局で訪れたものの数（標本）で、状態空間の大きさではない。対称な局面も別に数える
// - 「ランダムに指したときの偏り」は上手に指したときの偏りと違う（三目並べはランダムでは先手が大きく勝ち越すが、最善なら引き分け）
// - 内蔵の MCTS は弱い（反復が少なく、ロールアウトは 100 手で打ち切る）。長いゲームでは上手さの差が小さく出る
import {
  applyCreateOptionsSchema,
  effectiveDeadline,
  normalizedUtility,
  type AnyGameDefinition,
  type BaseGameAction,
  type BaseGameState,
  type CreateOptionField,
  type GameResult,
} from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { seatShortageHint, withSeatCount } from "@engine/shared/seats";
import { createSearchPlayer, type SearchPlayerChoice } from "@engine/shared/ai/createSearchPlayer";
import type { MoveEvaluation } from "@engine/shared/ai/IAIPlayer";
import {
  chiSquareUniform,
  summarize,
  wilsonInterval,
  type ChiSquareResult,
  type Distribution,
} from "@engine/shared/analysis/stats";

export type AnalysisPhase = "random" | "skill" | "mirror";

export interface AnalysisConfig {
  /** ランダム同士の対局の数。既定 200 */
  games?: number;
  /** 人数。既定はゲームの minPlayers（minPlayers〜maxPlayers に丸める） */
  players?: number;
  /** 部屋作成時の options（ホストと同じく createOptions / refineCreateOptions を通す） */
  options?: Record<string, unknown>;
  /** すべての乱数のもと。既定 "analysis" */
  seed?: string;
  /** 1 局の手数の上限。超えたら「終わらなかった」と数える。既定 1000 */
  maxSteps?: number;
  /** MCTS 1 席 + ランダムの対局の数。既定 0（行わない） */
  skillGames?: number;
  /** 全員 MCTS の対局の数。既定 0（行わない） */
  mirrorGames?: number;
  /** MCTS の 1 手あたりの反復回数。既定 200 */
  mctsIterations?: number;
  /** 覚えておく局面の数の上限（メモリを守る）。既定 200,000 */
  maxPositions?: number;
}

export interface AnalysisProgress {
  phase: AnalysisPhase;
  /** その段で終わった対局の数 */
  done: number;
  /** その段の対局の数 */
  total: number;
  /** 全体の進み具合（0〜1。スイープではスイープ全体の） */
  fraction: number;
}

export interface AnalysisRunOptions {
  /** 中断する（AnalysisAbortedError で終わる） */
  signal?: AbortSignal;
  onProgress?: (progress: AnalysisProgress) => void;
}

/** 中断したとき */
export class AnalysisAbortedError extends Error {
  constructor() {
    super("The analysis was aborted");
    this.name = "AnalysisAbortedError";
  }
}

/** 席ごとの結果 */
export interface SeatOutcome {
  /** 席の番号（0 始まり。着席順で、0 が最初に座った人） */
  seat: number;
  /** 勝った対局の数（勝者が複数の対局も、それぞれの勝ちに数える） */
  wins: number;
  /** 席の平均の利得（ゲームの単位。ゲームが GameResult.scores を返すときだけ）。勝率だけでは分からない結果の大きさ */
  payoff?: number;
  /** wins / 終局した対局 */
  winRate: number;
  /** winRate の 95% 信頼区間（Wilson） */
  winRateCi: [number, number];
  /** 平均の得点（0〜1。勝ち 1・引き分け 0.5・負け 0。ゲームが利得を返せば、範囲で 0〜1 に直した値。内蔵の AI と同じ数え方） */
  score: number;
}

/** 勝敗のまとめ */
export interface OutcomeStats {
  /** 終局した対局 */
  finished: number;
  /** 手数の上限までに終わらなかった・途中で止まった対局 */
  unfinished: number;
  seats: SeatOutcome[];
  /** 勝者のいない対局 */
  draws: number;
  drawRate: number;
  /** 勝者が複数（チーム・分け合い）の対局 */
  sharedWins: number;
  /** 単独の勝ちの数が席によらず同じか（席が 2 つ以上のとき）。p が小さいほど偏っている */
  seatBalance: ChiSquareResult | null;
}

/** 内蔵の MCTS が選んだ局面での、手の選択の重さ */
export interface ChoiceImpact {
  /** 測った局面（合法手が 2 つ以上で、MCTS が手ごとの評価を返した局面） */
  decisions: number;
  /** 最善手の評価 − 合法手の評価の平均（指す人から見た勝ちの見込み 0〜1 の差）の分布 */
  impact: Distribution;
  /** impact が 0.1 以上の局面の割合（ランダムに選ぶと勝ちの見込みを 10% 以上失う局面） */
  criticalRate: number;
}

export interface RandomPhaseReport {
  games: number;
  outcomes: OutcomeStats;
  /** 1 局の手数（終局しなかった対局も含む） */
  length: Distribution;
  /** 手番の人の合法手の数（1 手ごと） */
  branching: Distribution;
  /** 合法手が 1 つしかない手の割合（選ぶ余地の無い手） */
  forcedRate: number;
  /** 指す人から見えない情報がある手の割合 */
  hiddenInformationRate: number;
  /** 1 局の Σ log10(合法手の数)。その対局の道筋で分かれうる手順の数の桁（ゲーム木の大きさの目安） */
  gameTreeLog10: Distribution;
  positions: {
    /** 訪れた局面（のべ） */
    visited: number;
    /** 訪れた局面（異なるもの） */
    distinct: number;
    /** 対局を重ねるにつれて異なる局面がどう増えたか（頭打ちなら、到達しうる局面のほとんどを見ている） */
    curve: { games: number; distinct: number }[];
    /** 上限（maxPositions）に達して数えるのをやめた */
    capped: boolean;
  };
  /** 1 手あたりの計算時間（合法手の列挙 + 適用。ms） */
  msPerMove: number;
  /** ゲーム固有の指標（GameDefinition.analysis.metrics）。終局した対局の分布 */
  metrics: Record<string, Distribution>;
}

export interface SkillPhaseReport {
  games: number;
  /** MCTS の席の対局の結果（席は対局ごとに回す） */
  outcomes: OutcomeStats;
  /** MCTS の席の平均の得点 */
  score: number;
  /** 同じ席がランダムに指したときの平均の得点（random の段から） */
  baseline: number;
  /** score − baseline（上手さが結果に効く度合い。0 に近ければ運のゲームか、内蔵の MCTS では読み切れない） */
  gain: number;
  /** gain の 95% 信頼区間（MCTS の得点の Wilson の区間から基準を引いたもの） */
  gainCi: [number, number];
  length: Distribution;
  metrics: Record<string, Distribution>;
}

export interface MirrorPhaseReport {
  games: number;
  outcomes: OutcomeStats;
  length: Distribution;
  metrics: Record<string, Distribution>;
}

/** 報告に添える知らせ（画面・CLI が文言にする） */
export interface AnalysisNote {
  code:
    | "OPTION_DROPPED"
    | "UNFINISHED"
    | "STALLED"
    | "ERRORS"
    | "SEAT_IMBALANCE_RANDOM"
    | "SEAT_IMBALANCE_MIRROR"
    | "MANY_FORCED_MOVES"
    | "LOW_SKILL"
    | "SEARCH_FALLBACK_RANDOM"
    | "POSITIONS_CAPPED"
    | "POSITIONS_SATURATED"
    | "METRIC_ERROR";
  level: "info" | "warn";
  params?: Record<string, string | number>;
}

/** 1 局の記録（研究用に JSON に残す） */
export interface AnalysisGameRow {
  phase: AnalysisPhase;
  index: number;
  /** エンジンのシード（serverSeed = clientSeed） */
  seed: string;
  plies: number;
  finished: boolean;
  /** 勝った席（0 始まり） */
  winners: number[];
  /** skill の段で MCTS が座った席 */
  searchSeat?: number;
  metrics?: Record<string, number>;
}

export interface GameAnalysisReport {
  type: string;
  version: string;
  /** 実際に使った設定（既定値を埋め、options は検証を通したもの） */
  config: Required<Omit<AnalysisConfig, "options">> & { options: Record<string, unknown> };
  random: RandomPhaseReport;
  skill?: SkillPhaseReport;
  mirror?: MirrorPhaseReport;
  /** MCTS の段での手の選択の重さ（skill と mirror の MCTS の手から） */
  choiceImpact?: ChoiceImpact;
  /** MCTS の席が実際に使った探索（見えない情報があり決定化が無いと random-no-determinizer） */
  searchKinds: SearchPlayerChoice["kind"][];
  /** ルールセットの例外（最初の 1 件） */
  firstError?: string;
  notes: AnalysisNote[];
  elapsedMs: number;
  games: AnalysisGameRow[];
}

export interface SweepSpec {
  /** 振る options のキー */
  key: string;
  values: unknown[];
}

export interface SweepReport {
  type: string;
  key: string;
  entries: { value: unknown; report: GameAnalysisReport }[];
}

// --- 乱数（ルールの乱数とは別。手の選択・手番の人の選択・MCTS のシード） ---

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function seededRandom(seed: string): () => number {
  let h = hashString(seed) | 0;
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- 局面の見分け ---

/** 局面の見分けに使わない、エンジンが足す項目（版・ハッシュ・乱数の設定・時計・文言） */
const ENGINE_FIELDS = new Set([
  "version",
  "hash",
  "stateHashes",
  "prngConfig",
  "prngSecret",
  "turnClock",
  "turnDeadline",
  "message",
]);

function stableStringify(value: unknown, top = false): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined && !(top && ENGINE_FIELDS.has(k)))
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(",")}}`;
}

/** 53 ビットのハッシュ（cyrb53）。32 ビットだと数十万の局面で衝突が目立つため */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** 局面の鍵（エンジンが足す項目を除いた状態のハッシュ） */
export function positionKey(state: BaseGameState): string {
  return hash53(stableStringify(state, true));
}

// --- 対局 ---

/**
 * 対局で 1 席が使う AI。解析は "random" と "mcts" だけを使い、総当たり（tournament.ts）はそれ以外も使う。
 * - random: 合法手から一様に選ぶ
 * - mcts: 内蔵の MCTS（隠し情報があれば決定化つきの ISMCTS）。反復回数を指定できる（既定は config.mctsIterations）
 * - minimax: 内蔵の Minimax（隠し情報があれば PIMC）。読む深さを指定できる（既定 3）
 * - custom: 自分で書いた関数。合法手の中から 1 手返す（null なら合法手の最初）
 */
export type AnalysisAgent =
  | "random"
  | "mcts"
  | { kind: "random" }
  | { kind: "mcts"; iterations?: number }
  | { kind: "minimax"; depth?: number }
  | {
      kind: "custom";
      choose: (context: AgentContext) => BaseGameAction | null | Promise<BaseGameAction | null>;
    };

/** custom の AI に渡す、手番の局面 */
export interface AgentContext {
  /** 手番のプレイヤー */
  playerId: string;
  /** その人から見える状態（隠し情報があればマスク済み） */
  state: BaseGameState;
  /** 合法手 */
  legal: BaseGameAction[];
  /** 対局のシードから決まる乱数（0 以上 1 未満）。Math.random の代わりに使う（再現できる） */
  random: () => number;
}

type Agent = AnalysisAgent;

interface GameOutcome {
  plies: number;
  finished: boolean;
  /** 誰も指せず締切も無い・合法手が拒否された（ルールの誤り） */
  stalled?: string;
  winners: number[];
  /** 席ごとの得点（0〜1。勝ち 1・引き分け 0.5・負け 0。ゲームが利得を返せば範囲で直した値。終局したときだけ） */
  scores?: number[];
  /** 席ごとの利得そのもの（GameResult.scores。ゲームの単位。ゲームが返したときだけ） */
  payoffs?: number[];
  metrics: Record<string, number>;
}

interface GameObserver {
  decision?(mover: string, legalCount: number, hidden: boolean): void;
  position?(state: BaseGameState): void;
  choice?(impact: number): void;
  searchKind?(kind: SearchPlayerChoice["kind"]): void;
}

/** 対局のあいだ console.log を止める（エンジンが終局ごとにログを出すため）。待つ間は戻す */
class QuietLog {
  #saved: typeof console.log | null = null;
  mute() {
    if (this.#saved) return;
    this.#saved = console.log;
    console.log = () => {};
  }
  restore() {
    if (!this.#saved) return;
    console.log = this.#saved;
    this.#saved = null;
  }
}

interface Runner {
  def: AnyGameDefinition;
  config: GameAnalysisReport["config"];
  playerIds: string[];
  quiet: QuietLog;
  pause(): Promise<void>;
  metricError(name: string, err: unknown): void;
}

type ResolvedAgent = Exclude<AnalysisAgent, string>;

const normalizeAgent = (agent: AnalysisAgent): ResolvedAgent =>
  typeof agent === "string" ? { kind: agent } : agent;

/** 最善手（訪問回数が最多。同数なら評価の高い方）と、選択の重さ（最善の評価 − 評価した手の平均） */
function pickFromEvaluations(
  evaluations: MoveEvaluation[],
): { action: BaseGameAction; impact: number | null } | null {
  const total = evaluations.reduce((s, e) => s + e.visits, 0);
  if (total === 0) return null;
  let best = evaluations[0]!;
  for (const e of evaluations) {
    if (e.visits > best.visits || (e.visits === best.visits && e.value > best.value)) best = e;
  }
  // 訪問の少ない手の評価はぶれるので、ある程度読んだ手だけで比べる
  const threshold = Math.max(2, total * 0.02);
  const judged = evaluations.filter((e) => e.visits >= threshold);
  if (judged.length < 2) return { action: best.action, impact: null };
  const mean = judged.reduce((s, e) => s + e.value, 0) / judged.length;
  return { action: best.action, impact: Math.max(0, best.value - mean) };
}

async function playGame(
  runner: Runner,
  engineSeed: string,
  agentOf: (seat: number) => Agent,
  observer: GameObserver,
): Promise<GameOutcome> {
  const { def, config, playerIds, quiet } = runner;
  const random = seededRandom(`${engineSeed}/policy`);
  quiet.mute();
  const engine = new UniversalEngine<BaseGameState, BaseGameAction>(def.ruleset, {
    ...withSeatCount(config.options, playerIds.length),
    serverSeed: engineSeed,
    clientSeed: engineSeed,
  });
  let now = 1_700_000_000_000;
  const initial = engine.getState();
  // 席の無いゲームは着席しない（テストの道具と同じ）
  if (initial.players && Object.keys(initial.players).length > 0) {
    for (const playerId of playerIds) {
      if (!engine.dispatch({ type: "JOIN", playerId, timestamp: now })) {
        throw new Error(
          `${playerId} could not take a seat: ${seatShortageHint(engine.getState(), playerIds.length)}`,
        );
      }
    }
  }
  if (engine.getState().status === "WAITING") {
    engine.dispatch({ type: "START", playerId: playerIds[0], timestamp: now });
    if (engine.getState().status === "WAITING") {
      throw new Error(`the game could not be started with ${playerIds.length} players`);
    }
  }
  observer.position?.(engine.getState());

  let plies = 0;
  let stalled: string | undefined;
  for (let step = 0; step < config.maxSteps; step++) {
    const state = engine.getState();
    if (state.status === "FINISHED") break;
    const active = state.activePlayers ?? [];
    const movers: { playerId: string; legal: BaseGameAction[] }[] = [];
    for (const playerId of active) {
      const legal = engine.getLegalActions(playerId);
      if (legal.length > 0) movers.push({ playerId, legal });
    }
    if (movers.length === 0) {
      // 誰も指せないが締切がある（時間で進むゲーム）: サーバーの締切処理と同じく時間切れにする
      const deadline = effectiveDeadline(state);
      const timedOut =
        deadline !== undefined &&
        active.some((playerId) => {
          now = Math.max(now, deadline);
          return engine.dispatch({ type: "TIMEOUT", playerId, timestamp: now });
        });
      if (!timedOut) {
        stalled = `nobody can move (activePlayers: ${JSON.stringify(active)})`;
        break;
      }
      continue;
    }
    // 同時手番では、誰が先に出すかもランダムに決める（どの順でも全員がそろうまで互いの手は見えない）
    const { playerId: mover, legal } = movers[Math.floor(random() * movers.length)]!;
    const seat = playerIds.indexOf(mover);
    const agent = normalizeAgent(seat >= 0 ? agentOf(seat) : "random");
    const searches = agent.kind === "mcts" || agent.kind === "minimax";
    const hidden =
      observer.decision || searches || agent.kind === "custom"
        ? engine.hasHiddenInformationFor(mover)
        : false;
    observer.decision?.(mover, legal.length, hidden);

    let action: BaseGameAction;
    if (agent.kind === "random" || legal.length === 1) {
      action = legal[Math.floor(random() * legal.length)]!;
    } else if (agent.kind === "custom") {
      const view = hidden ? engine.getMaskedState(mover) : state;
      action = (await agent.choose({ playerId: mover, state: view, legal, random })) ?? legal[0]!;
      quiet.mute();
    } else {
      const choice = createSearchPlayer(def, agent.kind, mover, hidden, {
        iterations: agent.kind === "mcts" ? (agent.iterations ?? config.mctsIterations) : undefined,
        maxDepth: agent.kind === "minimax" ? agent.depth : undefined,
        seed: hashString(`${engineSeed}/search/${step}`),
      });
      observer.searchKind?.(choice.kind);
      const view = hidden ? engine.getMaskedState(mover) : state;
      const picked = choice.player.analyzeMoves
        ? pickFromEvaluations(
            (await choice.player.analyzeMoves(view, legal, { hiddenInformation: hidden })) ?? [],
          )
        : null;
      if (picked) {
        action = picked.action;
        if (picked.impact !== null) observer.choice?.(picked.impact);
      } else {
        action =
          (await choice.player.computeNextMove(view, legal, { hiddenInformation: hidden })) ??
          legal[0]!;
      }
      quiet.mute();
    }
    now += 1000;
    if (!engine.dispatch({ ...action, playerId: mover, timestamp: now }, { builtin: false })) {
      stalled = `a legal action was rejected: ${JSON.stringify(action)}`;
      break;
    }
    plies++;
    observer.position?.(engine.getState());
    await runner.pause();
    quiet.mute();
  }

  const final = engine.getState();
  const finished = final.status === "FINISHED";
  const result: GameResult = engine.checkWinCondition();
  const winners = finished
    ? (result.winnerIds ?? []).map((id) => playerIds.indexOf(id)).filter((i) => i >= 0)
    : [];
  const scores = finished
    ? playerIds.map((id) => normalizedUtility(result, id, def.ruleset.scoreRange))
    : undefined;
  const payoffs =
    finished && result.scores && playerIds.every((id) => Number.isFinite(result.scores![id]))
      ? playerIds.map((id) => result.scores![id]!)
      : undefined;
  const metrics: Record<string, number> = {};
  if (finished) {
    for (const [name, metric] of Object.entries(def.analysis?.metrics ?? {})) {
      try {
        const value = metric(final, { playerIds, result });
        if (typeof value === "number" && Number.isFinite(value)) metrics[name] = value;
      } catch (err) {
        runner.metricError(name, err);
      }
    }
  }
  return { plies, finished, ...(stalled ? { stalled } : {}), winners, scores, payoffs, metrics };
}

/** playAnalysisGame の入力 */
export interface PlayAnalysisGameInput {
  /** 人数（minPlayers〜maxPlayers に丸める）。既定は minPlayers */
  players?: number;
  /** 部屋作成時の options（createOptions / refineCreateOptions を通す） */
  options?: Record<string, unknown>;
  /** 対局のシード（ルールの乱数・ランダムに指す手・探索の乱数のもと） */
  seed: string;
  /** 1 局の手数の上限。既定 1000 */
  maxSteps?: number;
  /** 席ごとの AI（0 が最初に座る人） */
  agentOf: (seat: number) => AnalysisAgent;
  /** MCTS の既定の反復回数。既定 200 */
  mctsIterations?: number;
  signal?: AbortSignal;
}

/** playAnalysisGame の結果 */
export interface PlayedGame {
  finished: boolean;
  /** 勝った席（引き分けは空） */
  winners: number[];
  /** 席ごとの得点（0〜1。勝ち 1・引き分け 0.5・負け 0。ゲームが利得を返せば範囲で直した値。終局したときだけ） */
  scores?: number[];
  /** 席ごとの利得そのもの（ゲームの単位。ゲームが GameResult.scores を返したときだけ） */
  payoffs?: number[];
  plies: number;
  /** 誰も指せない・合法手が拒否された、などで止まった理由 */
  stalled?: string;
}

/**
 * 席ごとに AI を選んで 1 局だけ指す（総当たり tournament.ts が使う）。解析と同じ対局の道具なので、
 * 隠し情報・同時手番・締切・シードによる再現は解析と同じに扱う。ルールセットの例外はそのまま投げる。
 */
export async function playAnalysisGame(
  def: AnyGameDefinition,
  input: PlayAnalysisGameInput,
): Promise<PlayedGame> {
  const { config } = resolveConfig(def, {
    players: input.players,
    options: input.options,
    seed: input.seed,
    maxSteps: input.maxSteps,
    mctsIterations: input.mctsIterations,
  });
  const quiet = new QuietLog();
  let lastYield = Date.now();
  const runner: Runner = {
    def,
    config,
    playerIds: Array.from({ length: config.players }, (_, i) => `p${i + 1}`),
    quiet,
    async pause() {
      if (input.signal?.aborted) throw new AnalysisAbortedError();
      if (Date.now() - lastYield < 20) return;
      quiet.restore();
      await new Promise((done) => setTimeout(done, 0));
      lastYield = Date.now();
      if (input.signal?.aborted) throw new AnalysisAbortedError();
    },
    metricError() {},
  };
  try {
    const o = await playGame(runner, input.seed, input.agentOf, {});
    return {
      finished: o.finished,
      winners: o.winners,
      ...(o.scores ? { scores: o.scores } : {}),
      ...(o.payoffs ? { payoffs: o.payoffs } : {}),
      plies: o.plies,
      ...(o.stalled ? { stalled: o.stalled } : {}),
    };
  } finally {
    quiet.restore();
  }
}

// --- 集計 ---

function outcomeStats(outcomes: readonly GameOutcome[], seatCount: number): OutcomeStats {
  const finished = outcomes.filter((o) => o.finished);
  const wins = Array.from({ length: seatCount }, () => 0);
  const soleWins = Array.from({ length: seatCount }, () => 0);
  const scoreSums = Array.from({ length: seatCount }, () => 0);
  const payoffSums = Array.from({ length: seatCount }, () => 0);
  let payoffGames = 0;
  let draws = 0;
  let sharedWins = 0;
  for (const o of finished) {
    if (o.winners.length === 0) draws++;
    if (o.winners.length > 1) sharedWins++;
    for (const seat of o.winners) wins[seat]!++;
    if (o.winners.length === 1) soleWins[o.winners[0]!]!++;
    o.scores?.forEach((s, seat) => (scoreSums[seat]! += s));
    if (o.payoffs) {
      payoffGames++;
      o.payoffs.forEach((p, seat) => (payoffSums[seat]! += p));
    }
  }
  const n = finished.length;
  return {
    finished: n,
    unfinished: outcomes.length - n,
    seats: wins.map((w, seat) => ({
      seat,
      wins: w,
      winRate: n === 0 ? 0 : w / n,
      winRateCi: wilsonInterval(w, n),
      score: n === 0 ? 0 : scoreSums[seat]! / n,
      ...(payoffGames > 0 ? { payoff: payoffSums[seat]! / payoffGames } : {}),
    })),
    draws,
    drawRate: n === 0 ? 0 : draws / n,
    sharedWins,
    seatBalance: seatCount >= 2 ? chiSquareUniform(soleWins) : null,
  };
}

function metricDistributions(outcomes: readonly GameOutcome[]): Record<string, Distribution> {
  const values: Record<string, number[]> = {};
  for (const o of outcomes) {
    for (const [name, v] of Object.entries(o.metrics)) (values[name] ??= []).push(v);
  }
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, summarize(v)]));
}

function row(
  phase: AnalysisPhase,
  index: number,
  seed: string,
  o: GameOutcome,
  searchSeat?: number,
): AnalysisGameRow {
  return {
    phase,
    index,
    seed,
    plies: o.plies,
    finished: o.finished,
    winners: o.winners,
    ...(searchSeat !== undefined ? { searchSeat } : {}),
    ...(Object.keys(o.metrics).length > 0 ? { metrics: o.metrics } : {}),
  };
}

/** 設定を既定値で埋め、options を検証する */
function resolveConfig(
  def: AnyGameDefinition,
  config: AnalysisConfig,
): { config: GameAnalysisReport["config"]; dropped: string[] } {
  const { options, dropped } = applyCreateOptionsSchema(
    def.createOptions ?? {},
    config.options ?? {},
    def.refineCreateOptions,
  );
  const players = Math.min(
    def.maxPlayers,
    Math.max(def.minPlayers, Math.round(config.players ?? def.minPlayers)),
  );
  const count = (v: number | undefined, fallback: number, max: number) =>
    Math.min(max, Math.max(0, Math.floor(v ?? fallback)));
  return {
    config: {
      games: Math.max(1, count(config.games, 200, 100_000)),
      players,
      options,
      seed: config.seed || "analysis",
      maxSteps: Math.max(1, count(config.maxSteps, 1000, 1_000_000)),
      skillGames: count(config.skillGames, 0, 10_000),
      mirrorGames: count(config.mirrorGames, 0, 10_000),
      mctsIterations: Math.max(1, count(config.mctsIterations, 200, 100_000)),
      maxPositions: count(config.maxPositions, 200_000, 10_000_000),
    },
    dropped,
  };
}

/** 解析の段の数（進み具合の計算用）。MCTS の 1 局はランダムの 1 局よりずっと重いので重みを付ける */
const SEARCH_GAME_WEIGHT = 20;

/** ゲームを解析する */
export async function analyzeGame(
  def: AnyGameDefinition,
  input: AnalysisConfig = {},
  run: AnalysisRunOptions = {},
  /** スイープの中で呼ぶとき、全体の進み具合に直す */
  progressScale: { offset: number; scale: number } = { offset: 0, scale: 1 },
): Promise<GameAnalysisReport> {
  const started = Date.now();
  const { config, dropped } = resolveConfig(def, input);
  const playerIds = Array.from({ length: config.players }, (_, i) => `p${i + 1}`);
  const notes: AnalysisNote[] = [];
  const quiet = new QuietLog();
  const metricErrors = new Map<string, string>();
  let lastYield = Date.now();
  const runner: Runner = {
    def,
    config,
    playerIds,
    quiet,
    async pause() {
      if (run.signal?.aborted) throw new AnalysisAbortedError();
      if (Date.now() - lastYield < 20) return;
      // 待つ間（他の処理が動く間）は console.log を戻す
      quiet.restore();
      await new Promise((done) => setTimeout(done, 0));
      lastYield = Date.now();
      if (run.signal?.aborted) throw new AnalysisAbortedError();
    },
    metricError(name, err) {
      if (!metricErrors.has(name)) {
        metricErrors.set(name, err instanceof Error ? err.message : String(err));
      }
    },
  };

  const totalWork =
    config.games + (config.skillGames + config.mirrorGames) * SEARCH_GAME_WEIGHT || 1;
  let work = 0;
  const report = (phase: AnalysisPhase, done: number, total: number, weight: number) => {
    work += weight;
    run.onProgress?.({
      phase,
      done,
      total,
      fraction: progressScale.offset + (progressScale.scale * work) / totalWork,
    });
  };

  const rows: AnalysisGameRow[] = [];
  let firstError: string | undefined;
  let errors = 0;
  let stalled = 0;
  let firstStall: string | undefined;
  /** 1 局を指す。ルールセットの例外はその対局を「終わらなかった」として数えて続ける */
  const play = async (
    seed: string,
    agentOf: (seat: number) => Agent,
    observer: GameObserver,
  ): Promise<GameOutcome> => {
    try {
      const outcome = await playGame(runner, seed, agentOf, observer);
      if (outcome.stalled) {
        stalled++;
        firstStall ??= outcome.stalled;
      }
      return outcome;
    } catch (err) {
      if (err instanceof AnalysisAbortedError) throw err;
      errors++;
      firstError ??= err instanceof Error ? err.message : String(err);
      return { plies: 0, finished: false, winners: [], metrics: {} };
    } finally {
      quiet.restore();
    }
  };

  try {
    // 1. ランダム同士
    const branching: number[] = [];
    const treeSizes: number[] = [];
    let forced = 0;
    let hiddenDecisions = 0;
    const positions = new Set<string>();
    let visited = 0;
    let capped = false;
    const curve: { games: number; distinct: number }[] = [];
    const curveEvery = Math.max(1, Math.floor(config.games / 20));
    let moveMs = 0;
    let moves = 0;
    const randomOutcomes: GameOutcome[] = [];
    for (let i = 0; i < config.games; i++) {
      const seed = `${config.seed}/random/${i}`;
      let tree = 0;
      const startedAt = performance.now();
      const outcome = await play(seed, () => "random", {
        decision(_mover, count, hidden) {
          branching.push(count);
          tree += Math.log10(count);
          if (count === 1) forced++;
          if (hidden) hiddenDecisions++;
        },
        position(state) {
          visited++;
          if (capped) return;
          positions.add(positionKey(state));
          if (positions.size >= config.maxPositions) capped = true;
        },
      });
      moveMs += performance.now() - startedAt;
      moves += outcome.plies;
      treeSizes.push(tree);
      randomOutcomes.push(outcome);
      rows.push(row("random", i, seed, outcome));
      if ((i + 1) % curveEvery === 0 || i === config.games - 1) {
        curve.push({ games: i + 1, distinct: positions.size });
      }
      report("random", i + 1, config.games, 1);
      await runner.pause();
    }
    const randomOutcomeStats = outcomeStats(randomOutcomes, config.players);
    const random: RandomPhaseReport = {
      games: config.games,
      outcomes: randomOutcomeStats,
      length: summarize(randomOutcomes.map((o) => o.plies)),
      branching: summarize(branching),
      forcedRate: branching.length === 0 ? 0 : forced / branching.length,
      hiddenInformationRate: branching.length === 0 ? 0 : hiddenDecisions / branching.length,
      gameTreeLog10: summarize(treeSizes),
      positions: { visited, distinct: positions.size, curve, capped },
      msPerMove: moves === 0 ? 0 : moveMs / moves,
      metrics: metricDistributions(randomOutcomes),
    };
    positions.clear();

    // 2・3. MCTS の段
    const searchKinds = new Set<SearchPlayerChoice["kind"]>();
    const impacts: number[] = [];
    const searchObserver: GameObserver = {
      choice: (impact) => impacts.push(impact),
      searchKind: (kind) => searchKinds.add(kind),
    };

    let skill: SkillPhaseReport | undefined;
    if (config.skillGames > 0) {
      const outcomes: GameOutcome[] = [];
      const diffs: number[] = [];
      const baselines: number[] = [];
      const seatOutcomes: GameOutcome[] = [];
      for (let i = 0; i < config.skillGames; i++) {
        const seed = `${config.seed}/skill/${i}`;
        const searchSeat = i % config.players;
        const outcome = await play(
          seed,
          (seat) => (seat === searchSeat ? "mcts" : "random"),
          searchObserver,
        );
        outcomes.push(outcome);
        rows.push(row("skill", i, seed, outcome, searchSeat));
        if (outcome.scores) {
          const baseline = randomOutcomeStats.seats[searchSeat]!.score;
          diffs.push(outcome.scores[searchSeat]! - baseline);
          baselines.push(baseline);
        }
        // MCTS の席を席 0 に並べ直した結果（MCTS の席の勝率を outcomeStats で数えるため）
        seatOutcomes.push({
          ...outcome,
          winners: outcome.winners.map((w) => (w - searchSeat + config.players) % config.players),
          scores: outcome.scores && [
            ...outcome.scores.slice(searchSeat),
            ...outcome.scores.slice(0, searchSeat),
          ],
        });
        report("skill", i + 1, config.skillGames, SEARCH_GAME_WEIGHT);
        await runner.pause();
      }
      const gains = summarize(diffs);
      const baseline = summarize(baselines).mean;
      const score = gains.n === 0 ? 0 : gains.mean + baseline;
      // 得点（0〜1）の区間を Wilson で取り、基準を引く（全勝・全敗でも幅が 0 にならない）
      const [lo, hi] = wilsonInterval(score * gains.n, gains.n);
      skill = {
        games: config.skillGames,
        outcomes: outcomeStats(seatOutcomes, config.players),
        score,
        baseline,
        gain: gains.mean,
        gainCi: [lo - baseline, hi - baseline],
        length: summarize(outcomes.map((o) => o.plies)),
        metrics: metricDistributions(outcomes),
      };
    }

    let mirror: MirrorPhaseReport | undefined;
    if (config.mirrorGames > 0) {
      const outcomes: GameOutcome[] = [];
      for (let i = 0; i < config.mirrorGames; i++) {
        const seed = `${config.seed}/mirror/${i}`;
        const outcome = await play(seed, () => "mcts", searchObserver);
        outcomes.push(outcome);
        rows.push(row("mirror", i, seed, outcome));
        report("mirror", i + 1, config.mirrorGames, SEARCH_GAME_WEIGHT);
        await runner.pause();
      }
      mirror = {
        games: config.mirrorGames,
        outcomes: outcomeStats(outcomes, config.players),
        length: summarize(outcomes.map((o) => o.plies)),
        metrics: metricDistributions(outcomes),
      };
    }

    const choiceImpact: ChoiceImpact | undefined =
      skill || mirror
        ? {
            decisions: impacts.length,
            impact: summarize(impacts),
            criticalRate:
              impacts.length === 0 ? 0 : impacts.filter((v) => v >= 0.1).length / impacts.length,
          }
        : undefined;

    // 知らせ
    if (dropped.length > 0) {
      notes.push({ code: "OPTION_DROPPED", level: "warn", params: { keys: dropped.join(", ") } });
    }
    const allOutcomes = [random.outcomes, skill?.outcomes, mirror?.outcomes].filter(
      (o): o is OutcomeStats => !!o,
    );
    const unfinished = allOutcomes.reduce((s, o) => s + o.unfinished, 0) - errors - stalled;
    if (unfinished > 0) {
      notes.push({
        code: "UNFINISHED",
        level: "warn",
        params: { games: unfinished, maxSteps: config.maxSteps },
      });
    }
    if (stalled > 0) {
      notes.push({
        code: "STALLED",
        level: "warn",
        params: { games: stalled, detail: firstStall ?? "" },
      });
    }
    if (errors > 0) {
      notes.push({
        code: "ERRORS",
        level: "warn",
        params: { games: errors, detail: firstError ?? "" },
      });
    }
    const balance = random.outcomes.seatBalance;
    if (balance && balance.p < 0.01) {
      notes.push({
        code: "SEAT_IMBALANCE_RANDOM",
        level: "info",
        params: { p: balance.p },
      });
    }
    const mirrorBalance = mirror?.outcomes.seatBalance;
    if (mirrorBalance && mirrorBalance.p < 0.05) {
      notes.push({
        code: "SEAT_IMBALANCE_MIRROR",
        level: "warn",
        params: { p: mirrorBalance.p },
      });
    }
    if (random.forcedRate > 0.5) {
      notes.push({
        code: "MANY_FORCED_MOVES",
        level: "info",
        params: { rate: random.forcedRate },
      });
    }
    if (searchKinds.has("random-no-determinizer")) {
      notes.push({ code: "SEARCH_FALLBACK_RANDOM", level: "warn" });
    } else if (skill && skill.games >= 20 && skill.gainCi[1] < 0.05) {
      notes.push({ code: "LOW_SKILL", level: "info", params: { gain: skill.gain } });
    }
    if (random.positions.capped) {
      notes.push({
        code: "POSITIONS_CAPPED",
        level: "info",
        params: { max: config.maxPositions },
      });
    } else if (curve.length >= 4) {
      // 後ろの 1/4 の対局で異なる局面がほとんど増えなければ、到達しうる局面のほとんどを見ている
      const quarter = curve[Math.floor((curve.length * 3) / 4) - 1]!;
      const last = curve[curve.length - 1]!;
      if (last.distinct > 0 && (last.distinct - quarter.distinct) / last.distinct < 0.01) {
        notes.push({
          code: "POSITIONS_SATURATED",
          level: "info",
          params: { distinct: last.distinct },
        });
      }
    }
    for (const [name, message] of metricErrors) {
      notes.push({
        code: "METRIC_ERROR",
        level: "warn",
        params: { metric: name, detail: message },
      });
    }

    return {
      type: def.type,
      version: def.version,
      config,
      random,
      ...(skill ? { skill } : {}),
      ...(mirror ? { mirror } : {}),
      ...(choiceImpact ? { choiceImpact } : {}),
      searchKinds: [...searchKinds],
      ...(firstError ? { firstError } : {}),
      notes,
      elapsedMs: Date.now() - started,
      games: rows,
    };
  } finally {
    quiet.restore();
  }
}

/** options の 1 つのキーを振って、値ごとに解析する */
export async function analyzeSweep(
  def: AnyGameDefinition,
  input: AnalysisConfig,
  sweep: SweepSpec,
  run: AnalysisRunOptions = {},
): Promise<SweepReport> {
  const entries: SweepReport["entries"] = [];
  const count = sweep.values.length || 1;
  for (const [i, value] of sweep.values.entries()) {
    const report = await analyzeGame(
      def,
      { ...input, options: { ...input.options, [sweep.key]: value } },
      run,
      { offset: i / count, scale: 1 / count },
    );
    entries.push({ value, report });
  }
  return { type: def.type, key: sweep.key, entries };
}

/** 振る値の候補（入力欄の部品から）。整数・数は最小〜最大を最大 count 個、真偽は両方、選択肢は全部 */
export function suggestSweepValues(field: CreateOptionField, count = 5): unknown[] {
  switch (field.kind) {
    case "boolean":
      return [false, true];
    case "choice":
      return [...field.choices];
    case "integer":
    case "number": {
      const span = field.max - field.min;
      const step = field.step ?? (field.kind === "integer" ? 1 : span / (count - 1));
      const steps = Math.floor(span / step + 1e-9);
      const n = Math.min(count, steps + 1);
      const values = new Set<number>();
      for (let i = 0; i < n; i++) {
        const raw = field.min + (n === 1 ? 0 : (steps * i) / (n - 1)) * step;
        const snapped = field.min + Math.round((raw - field.min) / step) * step;
        values.add(Number(snapped.toFixed(6)));
      }
      return [...values];
    }
    case "string":
      return field.default !== undefined ? [field.default] : [];
  }
}
