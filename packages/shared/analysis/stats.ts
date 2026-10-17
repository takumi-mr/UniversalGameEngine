// packages/shared/analysis/stats.ts
//
// ゲームの解析（gameAnalysis.ts）が使う小さな統計の部品。外部のライブラリに頼らず、ブラウザでも Node でも動く。
// - 分布の要約（平均・標準偏差・分位点・ヒストグラム）
// - 割合の信頼区間（Wilson の 95% 区間。試行が少ない・割合が 0 や 1 に近いときも区間が [0, 1] からはみ出さない）
// - 一様性のカイ二乗検定（席ごとの勝ち数が席によらないか）の p 値

/** 分布の要約 */
export interface Distribution {
  n: number;
  mean: number;
  /** 標本標準偏差（n - 1 で割る）。n < 2 なら 0 */
  sd: number;
  min: number;
  p10: number;
  median: number;
  p90: number;
  max: number;
  /** 階級ごとの度数。整数で幅が狭ければ値ごと（from === to） */
  histogram: HistogramBin[];
}

/** ヒストグラムの階級（from 以上 to 以下。整数の値ごとの階級は from === to） */
export interface HistogramBin {
  from: number;
  to: number;
  count: number;
}

const EMPTY: Distribution = {
  n: 0,
  mean: 0,
  sd: 0,
  min: 0,
  p10: 0,
  median: 0,
  p90: 0,
  max: 0,
  histogram: [],
};

/** 並べ替え済みの配列の分位点（線形補間） */
function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** ヒストグラムの階級の数の上限 */
const MAX_BINS = 16;

function histogram(sorted: readonly number[], integer: boolean): HistogramBin[] {
  if (sorted.length === 0) return [];
  const min = sorted[0]!;
  const max = sorted[sorted.length - 1]!;
  let width: number;
  if (integer) {
    // 整数で幅が狭ければ値ごと、広ければ整数の幅の階級
    width = Math.max(1, Math.ceil((max - min + 1) / MAX_BINS));
  } else {
    width = max === min ? 1 : (max - min) / MAX_BINS;
  }
  const count = integer ? Math.ceil((max - min + 1) / width) : max === min ? 1 : MAX_BINS;
  const bins: HistogramBin[] = Array.from({ length: count }, (_, i) => {
    const from = min + i * width;
    return { from, to: integer ? from + width - 1 : from + width, count: 0 };
  });
  for (const v of sorted) {
    const index = Math.min(count - 1, Math.floor((v - min) / width));
    bins[index]!.count++;
  }
  return bins;
}

/** 数の並びを要約する */
export function summarize(values: readonly number[]): Distribution {
  if (values.length === 0) return { ...EMPTY, histogram: [] };
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((s, v) => s + v, 0) / n;
  const variance = n < 2 ? 0 : sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
  return {
    n,
    mean,
    sd: Math.sqrt(variance),
    min: sorted[0]!,
    p10: quantile(sorted, 0.1),
    median: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
    max: sorted[n - 1]!,
    histogram: histogram(
      sorted,
      sorted.every((v) => Number.isInteger(v)),
    ),
  };
}

/** 割合 successes / trials の Wilson の 95% 信頼区間。trials が 0 なら [0, 1] */
export function wilsonInterval(successes: number, trials: number, z = 1.96): [number, number] {
  if (trials <= 0) return [0, 1];
  const p = successes / trials;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

/** ln Γ(x)（Lanczos 近似） */
function logGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const ci of c) ser += ci / ++y;
  return -tmp + Math.log((2.5066282746310007 * ser) / x);
}

/** 正則化された上側不完全ガンマ関数 Q(a, x) = Γ(a, x) / Γ(a) */
function upperRegularizedGamma(a: number, x: number): number {
  if (x <= 0) return 1;
  const gln = logGamma(a);
  if (x < a + 1) {
    // 級数展開で P(a, x) を求めて 1 - P
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 500; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-14) break;
    }
    return Math.max(0, 1 - sum * Math.exp(-x + a * Math.log(x) - gln));
  }
  // 連分数（Lentz 法）で Q(a, x)
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return Math.min(1, Math.exp(-x + a * Math.log(x) - gln) * h);
}

/** カイ二乗分布（自由度 df）の上側確率 P(X >= stat) */
export function chiSquarePValue(stat: number, df: number): number {
  if (df <= 0) return 1;
  return upperRegularizedGamma(df / 2, stat / 2);
}

export interface ChiSquareResult {
  /** 統計量 Σ (観測 - 期待)² / 期待 */
  stat: number;
  df: number;
  /** 「どの区分も同じ確率」という仮説のもとで、これ以上偏る確率 */
  p: number;
}

/** 度数 counts が一様かのカイ二乗検定。区分が 2 未満・合計が 0 なら null */
export function chiSquareUniform(counts: readonly number[]): ChiSquareResult | null {
  const total = counts.reduce((s, c) => s + c, 0);
  if (counts.length < 2 || total === 0) return null;
  const expected = total / counts.length;
  const stat = counts.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
  const df = counts.length - 1;
  return { stat, df, p: chiSquarePValue(stat, df) };
}
