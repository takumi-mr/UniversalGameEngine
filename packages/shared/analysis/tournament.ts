// packages/shared/analysis/tournament.ts
//
// AI の総当たり: 登録した AI（ランダム・探索の設定違い・自分で書いた関数など）をたくさん対戦させ、
// AI × AI の利得の表を作り、強さの並び（Bradley–Terry の Elo）と、メタゲームの均衡（循環していないか）を出す。
// 解析（gameAnalysis.ts）が「ルールの診断」なのに対し、これは「AI 群どうしの比較」。対局の道具は解析と同じなので、
// 隠し情報・同時手番・締切・シードによる再現は解析と同じに扱う。
//
// - 2 人: 全ての組み合わせを、席を入れ替えながら gamesPerPairing 局ずつ指す。表は「行の AI が列の AI と戦った平均得点」
//   （勝ち 1・引き分け 0.5・負け 0）。Elo と均衡は、この表から出す
// - 3 人以上: 組み合わせが爆発するので、席ごとに AI を無作為に選ぶ対局（lineup）を標本として指し、AI ごとの平均得点を出す
//   （表・Elo・均衡は出さない）
//
// 同じ config なら同じ報告になる（対局のシード・組み合わせの無作為抽出を config.seed から決める。探索は反復回数で打ち切る）。
import type { AnyGameDefinition } from "@engine/sdk";
import {
  AnalysisAbortedError,
  playAnalysisGame,
  type AnalysisAgent,
  type PlayedGame,
} from "@engine/shared/analysis/gameAnalysis";
import { bradleyTerryElo, nashMixture } from "@engine/shared/analysis/metaGame";
import { wilsonInterval } from "@engine/shared/analysis/stats";

export { AnalysisAbortedError };

export interface TournamentAgent {
  /** 表に出す名前（重複しない） */
  id: string;
  agent: AnalysisAgent;
}

export interface TournamentConfig {
  agents: TournamentAgent[];
  /** 2 人: 組み合わせごとの対局数（席を入れ替えながら）。既定 20。3 人以上: lineup の対局数は agents の数に応じて決める */
  gamesPerPairing?: number;
  /** 人数。既定はゲームの minPlayers（minPlayers〜maxPlayers に丸める） */
  players?: number;
  options?: Record<string, unknown>;
  /** すべての乱数のもと。既定 "tournament" */
  seed?: string;
  maxSteps?: number;
  /** MCTS の既定の反復回数。既定 200 */
  mctsIterations?: number;
}

export interface TournamentRunOptions {
  signal?: AbortSignal;
  onProgress?(progress: { done: number; total: number }): void;
}

/** 2 人の組み合わせ 1 つの結果（a は agents の並びで先の AI） */
export interface PairingResult {
  a: string;
  b: string;
  games: number;
  /** 終局しなかった対局 */
  unfinished: number;
  aWins: number;
  bWins: number;
  draws: number;
  /** a の平均得点（0〜1。勝ち 1・引き分け 0.5・負け 0。ゲームが利得を返せば、範囲で 0〜1 に直した値）と 95% 信頼区間
   * （勝ち・引き分け・負けだけなら Wilson。引き分けは半分の勝ちとして近似。利得が段階的なら正規近似） */
  aScore: number;
  aScoreCi: [number, number];
  /** b の平均得点（ゼロ和なら 1 − aScore。そうでないゲーム（一般和）では合計が 1 にならない） */
  bScore: number;
  /** a・b の平均の利得そのもの（ゲームの単位。ゲームが GameResult.scores を返すときだけ） */
  aPayoff?: number;
  bPayoff?: number;
  /** a が先に座った（席 1）対局での a の平均得点と、b が先に座った対局での a の平均得点 */
  aScoreAsFirst: number | null;
  aScoreAsSecond: number | null;
}

/** AI ごとのまとめ */
export interface Standing {
  id: string;
  /** 終局した対局のうち、この AI が指した席の数 */
  games: number;
  /** 平均得点（2 人: 全ての相手との組み合わせの平均。3 人以上: lineup での平均） */
  meanScore: number;
  /** Bradley–Terry の Elo（2 人のとき。平均 1500） */
  elo: number | null;
  /** メタゲームの均衡での確率（2 人のとき） */
  nash: number | null;
}

export interface TournamentReport {
  type: string;
  version: string;
  config: {
    players: number;
    gamesPerPairing: number;
    seed: string;
    maxSteps: number;
    mctsIterations: number;
    options: Record<string, unknown>;
    agents: string[];
  };
  /** 強い順（2 人は Elo、3 人以上は平均得点） */
  standings: Standing[];
  /** 2 人: 組み合わせごとの結果 */
  pairings: PairingResult[];
  /** 2 人: 表。scoreMatrix[i][j] = agents[i] が agents[j] と戦った平均得点（0〜1。対角は 0.5）。gameMatrix は終局した対局数 */
  scoreMatrix: number[][] | null;
  gameMatrix: number[][] | null;
  /** 2 人: 表がゼロ和（行と列の得点の和がどこでも 1）か。そうでないゲームは均衡を出さない（nash は null） */
  zeroSum: boolean | null;
  /** 2 人: メタゲームの均衡の当てはまり（0 に近いほどよい。標本の誤差より小さければ十分） */
  nashExploitability: number | null;
  /** 全対局のうち、先に座った席（席 1）の平均得点（0.5 より大きいほど先手有利） */
  firstSeatScore: number | null;
  /** 全体のうち終局しなかった対局 */
  unfinished: number;
  /** 例外・停止の知らせ（最初の 1 つ） */
  problem?: string;
  elapsedMs: number;
}

/** 手作りの乱数（文字列のシードから決まる） */
function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 平均の 95% 信頼区間（正規近似。0〜1 に収める）。sum は得点の和、squares は得点の 2 乗の和 */
function normalInterval(sum: number, squares: number, n: number): [number, number] {
  if (n < 2) return [0, 1];
  const mean = sum / n;
  const variance = Math.max(0, (squares - n * mean * mean) / (n - 1));
  const half = (1.96 * Math.sqrt(variance)) / Math.sqrt(n);
  return [Math.max(0, mean - half), Math.min(1, mean + half)];
}

/** AI の総当たりを行う */
export async function runTournament(
  def: AnyGameDefinition,
  config: TournamentConfig,
  run: TournamentRunOptions = {},
): Promise<TournamentReport> {
  const started = Date.now();
  const agents = config.agents;
  if (agents.length < 2) throw new Error("A tournament needs at least 2 agents");
  const ids = agents.map((a) => a.id);
  if (new Set(ids).size !== ids.length) throw new Error("Agent ids must be unique");

  const players = Math.min(
    def.maxPlayers,
    Math.max(def.minPlayers, Math.round(config.players ?? def.minPlayers)),
  );
  const gamesPerPairing = Math.max(1, Math.floor(config.gamesPerPairing ?? 20));
  const seed = config.seed || "tournament";
  const maxSteps = Math.max(1, Math.floor(config.maxSteps ?? 1000));
  const mctsIterations = Math.max(1, Math.floor(config.mctsIterations ?? 200));
  const options = config.options ?? {};

  const play = (gameSeed: string, agentOf: (seat: number) => AnalysisAgent): Promise<PlayedGame> =>
    playAnalysisGame(def, {
      players,
      options,
      seed: gameSeed,
      maxSteps,
      mctsIterations,
      agentOf,
      signal: run.signal,
    });

  let problem: string | undefined;
  let unfinished = 0;
  let firstSeatSum = 0;
  let firstSeatGames = 0;
  /** 終局した対局の結果を取り込み、ルールの例外・停止は知らせて終わらなかった対局に数える */
  const settle = async (
    gameSeed: string,
    agentOf: (seat: number) => AnalysisAgent,
  ): Promise<PlayedGame | null> => {
    try {
      const game = await play(gameSeed, agentOf);
      if (game.stalled) problem ??= game.stalled;
      if (!game.finished || !game.scores) {
        unfinished++;
        return null;
      }
      firstSeatSum += game.scores[0] ?? 0;
      firstSeatGames++;
      return game;
    } catch (err) {
      if (err instanceof AnalysisAbortedError) throw err;
      problem ??= err instanceof Error ? err.message : String(err);
      unfinished++;
      return null;
    }
  };

  const pairCount = (agents.length * (agents.length - 1)) / 2;
  const lineupGames = gamesPerPairing * pairCount;
  const total = players === 2 ? pairCount * gamesPerPairing : lineupGames;
  let done = 0;
  const tick = () => run.onProgress?.({ done: ++done, total });

  const base = {
    type: def.type,
    version: def.version,
    config: {
      players,
      gamesPerPairing,
      seed,
      maxSteps,
      mctsIterations,
      options,
      agents: ids,
    },
  };

  if (players === 2) {
    const n = agents.length;
    const scoreSum = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
    const gameCount = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
    const pairings: PairingResult[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let aWins = 0;
        let bWins = 0;
        let draws = 0;
        let unfinishedHere = 0;
        let aSum = 0;
        let bSum = 0;
        let aSquares = 0;
        let graded = false;
        let aPayoffSum = 0;
        let bPayoffSum = 0;
        let payoffGames = 0;
        let firstSum = 0;
        let firstCount = 0;
        let secondSum = 0;
        let secondCount = 0;
        for (let k = 0; k < gamesPerPairing; k++) {
          // 席を入れ替える（偶数番目は a が先に座る）
          const aFirst = k % 2 === 0;
          const game = await settle(`${seed}/${ids[i]}-vs-${ids[j]}/${k}`, (seat) =>
            (seat === 0) === aFirst ? agents[i]!.agent : agents[j]!.agent,
          );
          tick();
          if (!game) {
            unfinishedHere++;
            continue;
          }
          const aSeat = aFirst ? 0 : 1;
          const aScore = game.scores![aSeat]!;
          const bScore = game.scores![1 - aSeat]!;
          aSum += aScore;
          bSum += bScore;
          aSquares += aScore * aScore;
          if (![0, 0.5, 1].includes(aScore)) graded = true;
          if (game.payoffs) {
            aPayoffSum += game.payoffs[aSeat]!;
            bPayoffSum += game.payoffs[1 - aSeat]!;
            payoffGames++;
          }
          if (aFirst) {
            firstSum += aScore;
            firstCount++;
          } else {
            secondSum += aScore;
            secondCount++;
          }
          // 勝ち・引き分け・負けは勝者から数える（利得が段階的でも、誰が勝ったかは変わらない）
          const aWon = game.winners.includes(aSeat);
          const bWon = game.winners.includes(1 - aSeat);
          if (aWon && !bWon) aWins++;
          else if (bWon && !aWon) bWins++;
          else draws++;
        }
        const finished = gamesPerPairing - unfinishedHere;
        const aMean = finished === 0 ? 0.5 : aSum / finished;
        scoreSum[i]![j] = aSum;
        scoreSum[j]![i] = bSum;
        gameCount[i]![j] = gameCount[j]![i] = finished;
        pairings.push({
          a: ids[i]!,
          b: ids[j]!,
          games: finished,
          unfinished: unfinishedHere,
          aWins,
          bWins,
          draws,
          aScore: aMean,
          aScoreCi: graded
            ? normalInterval(aSum, aSquares, finished)
            : wilsonInterval(Math.round(aSum), finished),
          bScore: finished === 0 ? 0.5 : bSum / finished,
          ...(payoffGames > 0
            ? { aPayoff: aPayoffSum / payoffGames, bPayoff: bPayoffSum / payoffGames }
            : {}),
          aScoreAsFirst: firstCount === 0 ? null : firstSum / firstCount,
          aScoreAsSecond: secondCount === 0 ? null : secondSum / secondCount,
        });
      }
    }
    const scoreMatrix = scoreSum.map((row, i) =>
      row.map((sum, j) =>
        i === j ? 0.5 : gameCount[i]![j]! === 0 ? 0.5 : sum / gameCount[i]![j]!,
      ),
    );
    const elo = bradleyTerryElo(scoreMatrix, gameCount);
    // 均衡は「2 人ゼロ和・対称」の表にだけ意味がある（行と列の得点の和がどこでも 1）
    const zeroSum = scoreMatrix.every((row, i) =>
      row.every(
        (v, j) =>
          i === j || gameCount[i]![j]! === 0 || Math.abs(v + scoreMatrix[j]![i]! - 1) < 0.05,
      ),
    );
    const nash = zeroSum ? nashMixture(scoreMatrix) : null;
    const standings: Standing[] = ids
      .map((id, i) => {
        const opponents = ids.map((_, j) => j).filter((j) => j !== i && gameCount[i]![j]! > 0);
        const meanScore =
          opponents.length === 0
            ? 0.5
            : opponents.reduce((s, j) => s + scoreMatrix[i]![j]!, 0) / opponents.length;
        return {
          id,
          games: opponents.reduce((s, j) => s + gameCount[i]![j]!, 0),
          meanScore,
          elo: elo[i]!,
          nash: nash ? nash.mixture[i]! : null,
        };
      })
      .sort((a, b) => (b.elo ?? 0) - (a.elo ?? 0));
    return {
      ...base,
      standings,
      pairings,
      scoreMatrix,
      gameMatrix: gameCount,
      zeroSum,
      nashExploitability: nash ? nash.exploitability : null,
      firstSeatScore: firstSeatGames === 0 ? null : firstSeatSum / firstSeatGames,
      unfinished,
      ...(problem ? { problem } : {}),
      elapsedMs: Date.now() - started,
    };
  }

  // 3 人以上: 席ごとに AI を無作為に選ぶ対局（lineup）を標本として指す
  const random = seededRandom(`${seed}/lineup`);
  const scoreSums = ids.map(() => 0);
  const seatsPlayed = ids.map(() => 0);
  for (let k = 0; k < lineupGames; k++) {
    const lineup = Array.from({ length: players }, () => Math.floor(random() * agents.length));
    const game = await settle(`${seed}/lineup/${k}`, (seat) => agents[lineup[seat]!]!.agent);
    tick();
    if (!game) continue;
    lineup.forEach((agentIndex, seat) => {
      scoreSums[agentIndex]! += game.scores![seat] ?? 0;
      seatsPlayed[agentIndex]!++;
    });
  }
  const standings: Standing[] = ids
    .map((id, i) => ({
      id,
      games: seatsPlayed[i]!,
      meanScore: seatsPlayed[i] === 0 ? 0 : scoreSums[i]! / seatsPlayed[i]!,
      elo: null,
      nash: null,
    }))
    .sort((a, b) => b.meanScore - a.meanScore);
  return {
    ...base,
    standings,
    pairings: [],
    scoreMatrix: null,
    gameMatrix: null,
    zeroSum: null,
    nashExploitability: null,
    firstSeatScore: firstSeatGames === 0 ? null : firstSeatSum / firstSeatGames,
    unfinished,
    ...(problem ? { problem } : {}),
    elapsedMs: Date.now() - started,
  };
}
