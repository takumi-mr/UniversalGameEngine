// packages/shared/analysis/metaGame.ts
//
// 総当たりの結果（AI × AI の利得の表）を分析する小さな道具。表は小さい（AI の数 × AI の数）ので、
// ゲームそのものが大きくても、ここは厳密に・すぐ計算できる。
//
// - bradleyTerryElo: 勝ち負けから AI の強さ（Elo の目盛り）を最尤で推す
// - nashMixture: 表を「2 人ゼロ和・対称」のゲームとみて、均衡の混合戦略を近似する
//   （「どの AI にも安定して勝てる AI がいるか」「じゃんけんのように循環していないか」が分かる）
//
// 表の値は対局の標本なので誤差を含む。均衡の混合戦略は表への近似で、その当てはまり（exploitability）も返す。

/**
 * Bradley–Terry 型の強さ（Elo の目盛り）。
 * scores[i][j] = i が j と戦った平均の得点（勝ち 1・引き分け 0.5・負け 0）、games[i][j] = その対局数。
 * 全員の平均を 1500 にそろえる。1 勝も（1 敗も）しない AI の強さが無限にならないよう、強さ 1 の仮想の相手と
 * 1 局だけ引き分けた、という弱い事前を足す。
 */
export function bradleyTerryElo(scores: number[][], games: number[][]): number[] {
  const n = scores.length;
  if (n === 0) return [];
  // 勝ち点 w[i][j]（i が j から取った得点）と対局数
  const wins = (i: number, j: number) => (scores[i]![j] ?? 0.5) * (games[i]![j] ?? 0);
  const strength = Array.from({ length: n }, () => 1);
  for (let iteration = 0; iteration < 2000; iteration++) {
    let change = 0;
    const next = strength.map((p, i) => {
      let won = 0.5; // 仮想の相手との引き分け
      let denominator = 1 / (p + 1); // 仮想の相手（強さ 1）との 1 局
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const played = games[i]![j] ?? 0;
        if (played === 0) continue;
        won += wins(i, j);
        denominator += played / (p + strength[j]!);
      }
      return won / denominator;
    });
    // 全員の幾何平均を 1 にそろえて、目盛りが漂わないようにする
    const mean = Math.exp(next.reduce((s, v) => s + Math.log(v), 0) / n);
    next.forEach((v, i) => {
      const normalized = v / mean;
      change = Math.max(change, Math.abs(normalized - strength[i]!));
      strength[i] = normalized;
    });
    if (change < 1e-10) break;
  }
  return strength.map((p) => 1500 + 400 * Math.log10(p));
}

export interface NashMixture {
  /** 均衡の混合戦略（AI ごとの確率。合計 1） */
  mixture: number[];
  /**
   * 近似の当てはまり: この混合に対して、最も得をする AI の平均得点 − 0.5（引き分けの水準）。
   * 0 に近いほど均衡に近い（表が対称・ゼロ和なら、均衡では誰も 0.5 より得をしない）。標本の誤差より小さければ十分
   */
  exploitability: number;
}

/**
 * 表（scores[i][j] = i が j と戦った平均の得点。i と j の和が 1 の、対称なゼロ和）の均衡の混合戦略を近似する。
 * 乗法的更新（Hedge）で両側が学び、平均の戦略を取る（反復回数に対して誤差は 1/√T で小さくなる）。
 */
export function nashMixture(scores: number[][], iterations = 20_000): NashMixture {
  const n = scores.length;
  if (n === 0) return { mixture: [], exploitability: 0 };
  if (n === 1) return { mixture: [1], exploitability: 0 };
  // 利得（引き分けを 0 に）。行が最大化、列が最小化
  const payoff = scores.map((row, i) => row.map((v, j) => (i === j ? 0 : v - 0.5)));
  const eta = Math.sqrt((8 * Math.log(n)) / iterations);
  let x = Array.from({ length: n }, () => 1 / n);
  let y = Array.from({ length: n }, () => 1 / n);
  const sumX = Array.from({ length: n }, () => 0);
  const sumY = Array.from({ length: n }, () => 0);
  for (let t = 0; t < iterations; t++) {
    const gainX = payoff.map((row) => row.reduce((s, v, j) => s + v * y[j]!, 0));
    const lossY = Array.from({ length: n }, (_, j) =>
      payoff.reduce((s, row, i) => s + row[j]! * x[i]!, 0),
    );
    x = normalize(x.map((p, i) => p * Math.exp(eta * gainX[i]! * 2)));
    y = normalize(y.map((p, j) => p * Math.exp(-eta * lossY[j]! * 2)));
    for (let i = 0; i < n; i++) {
      sumX[i]! += x[i]!;
      sumY[i]! += y[i]!;
    }
  }
  // 対称なゲームなので、両側の平均を混ぜて 1 つの混合にする
  const mixture = normalize(sumX.map((v, i) => v + sumY[i]!));
  // その混合に対して、純粋な AI が取れる最大の平均得点 − 0.5
  const best = Math.max(...payoff.map((row) => row.reduce((s, v, j) => s + v * mixture[j]!, 0)));
  return { mixture, exploitability: Math.max(0, best) };
}

function normalize(values: number[]): number[] {
  const total = values.reduce((s, v) => s + v, 0);
  return total > 0 ? values.map((v) => v / total) : values.map(() => 1 / values.length);
}
