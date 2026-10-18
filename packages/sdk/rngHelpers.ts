// packages/sdk/rngHelpers.ts
import type { IGameRNG } from "@engine/sdk/IGameRNG";

/**
 * 乱数の抽選の共通部品（確率・一様・重み付き・シャッフル）。
 *
 * どれも引数の `rng` だけを使い、**乱数の消費の仕方（どのメソッドを何回呼ぶか）を契約として固定する**。
 * リプレイは同じシードで同じ順に乱数を引き直して再現するので、消費の仕方が変わると
 * 記録済みの対局が別の展開になる。ここを変えるときは `rngHelpers.test.ts` の「消費の仕方」も
 * 一緒に変わるはずで、それは破壊的変更（使っているゲームのルールのメジャーを上げる）。
 *
 * 引数が壊れているとき（空の配列・負や NaN の重み・範囲外の確率）は黙って偏った結果を返さず、
 * `RangeError` で失敗させる。
 */

/** `nextInt` で表せる範囲の大きさの上限（実装は 32 ビットの整数から作るため） */
const MAX_INT_RANGE = 2 ** 32;

/**
 * 確率 `probability` で true。`nextFloat()` を 1 回消費する（`probability` が 0 や 1 でも引く）。
 */
export function chance(rng: IGameRNG, probability: number): boolean {
  if (!(probability >= 0 && probability <= 1)) {
    throw new RangeError(`chance: probability must be in [0, 1] (got ${probability})`);
  }
  return rng.nextFloat() < probability;
}

/**
 * 0 以上 `length` 未満の添字を一様に選ぶ。`nextInt(0, length - 1)` を 1 回消費する。
 */
export function pickIndex(rng: IGameRNG, length: number): number {
  if (!Number.isInteger(length) || length <= 0 || length > MAX_INT_RANGE) {
    throw new RangeError(`pickIndex: length must be an integer in [1, 2^32] (got ${length})`);
  }
  return rng.nextInt(0, length - 1);
}

/**
 * 配列から 1 つを一様に選ぶ。`nextInt(0, items.length - 1)` を 1 回消費する。空の配列は失敗する。
 */
export function pickOne<T>(rng: IGameRNG, items: readonly T[]): T {
  if (items.length === 0) throw new RangeError("pickOne: items must not be empty");
  return items[pickIndex(rng, items.length)]!;
}

/**
 * 配列から 1 つを一様に選んで取り除き、その値を返す（配列はその場で変わる）。
 * `nextInt(0, items.length - 1)` を 1 回消費する。空の配列は失敗する。
 */
export function takeRandom<T>(rng: IGameRNG, items: T[]): T {
  if (items.length === 0) throw new RangeError("takeRandom: items must not be empty");
  return items.splice(pickIndex(rng, items.length), 1)[0]!;
}

/**
 * 重複なしで `count` 個を一様に選ぶ（元の配列は変えない）。選んだ順に並ぶ。
 * 項目が `count` より少なければ全部を（無作為な順で）返す。
 * 残りの数を m として `nextInt(0, m - 1)` を 1 回ずつ、計 `min(count, items.length)` 回消費する
 * （`takeRandom` の繰り返しと同じ）。
 */
export function sample<T>(rng: IGameRNG, items: readonly T[], count: number): T[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`sample: count must be an integer >= 0 (got ${count})`);
  }
  const pool = [...items];
  const out: T[] = [];
  while (out.length < count && pool.length > 0) out.push(takeRandom(rng, pool));
  return out;
}

/**
 * 配列をその場でシャッフルして返す（フィッシャー–イェーツ）。
 * `i = length - 1, ..., 1` の順に `nextInt(0, i)` を 1 回ずつ（計 `length - 1` 回）消費する。
 */
export function shuffleInPlace<T>(rng: IGameRNG, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
  return items;
}

/** シャッフルした新しい配列を返す（元の配列は変えない）。消費の仕方は `shuffleInPlace` と同じ */
export function shuffled<T>(rng: IGameRNG, items: readonly T[]): T[] {
  return shuffleInPlace(rng, [...items]);
}

/** 重み付きの抽選表。同じ表で何度も引くときは作り置きして使い回す */
export interface WeightedTable<T> {
  /** 1 つ引く。乱数の消費は `createWeightedTable` の説明のとおり 1 回 */
  pick(rng: IGameRNG): T;
  /** 1 つ引いて、その添字を返す（消費は `pick` と同じ） */
  pickIndex(rng: IGameRNG): number;
  /** 表の項目（作ったときの写し） */
  readonly items: readonly T[];
  /** 重みの合計 */
  readonly totalWeight: number;
}

/**
 * 重み付きの抽選表を作る。各項目が選ばれる確率は `weights[i] / 重みの合計`。重み 0 の項目は選ばれない。
 *
 * 乱数の消費（1 回引くごと）:
 * - 重みがすべて整数で合計が 2^32 以下なら、`nextInt(0, 合計 - 1)` を 1 回（確率がちょうど整数比になる）。
 * - そうでなければ `nextFloat()` を 1 回。
 *
 * 例: `createWeightedTable([4, 2], [1, 9])` の 1 回は `nextInt(0, 9) === 0 ? 4 : 2` と同じ結果になる。
 */
export function createWeightedTable<T>(
  items: readonly T[],
  weights: readonly number[],
): WeightedTable<T> {
  if (items.length !== weights.length) {
    throw new RangeError(
      `weighted: items and weights must have the same length (${items.length} vs ${weights.length})`,
    );
  }
  if (items.length === 0) throw new RangeError("weighted: items must not be empty");
  // cumulative[i] = weights[0] + ... + weights[i]。r（0 以上 合計 未満）に対し cumulative[i] > r となる最小の i を選ぶ
  const cumulative: number[] = [];
  let total = 0;
  let integral = true;
  for (const [i, w] of weights.entries()) {
    if (!(Number.isFinite(w) && w >= 0)) {
      throw new RangeError(`weighted: weights[${i}] must be a finite number >= 0 (got ${w})`);
    }
    if (!Number.isInteger(w)) integral = false;
    total += w;
    cumulative.push(total);
  }
  if (!(total > 0) || !Number.isFinite(total)) {
    throw new RangeError(`weighted: the total weight must be a finite number > 0 (got ${total})`);
  }
  const useInt = integral && total <= MAX_INT_RANGE;
  // 小数の丸めで r が合計ぎりぎりになったときの受け皿（重みが正の最後の項目）
  let lastPositive = weights.length - 1;
  while (weights[lastPositive] === 0) lastPositive--;
  const copy = [...items];

  const pickIndexOf = (rng: IGameRNG): number => {
    const r = useInt ? rng.nextInt(0, total - 1) : rng.nextFloat() * total;
    let lo = 0;
    let hi = cumulative.length - 1;
    if (!(r < cumulative[hi]!)) return lastPositive;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cumulative[mid]! > r) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };

  return {
    items: copy,
    totalWeight: total,
    pickIndex: pickIndexOf,
    pick: (rng) => copy[pickIndexOf(rng)]!,
  };
}

/**
 * 重み付きで 1 つ選ぶ（その場で表を作る）。乱数の消費は `createWeightedTable` の 1 回と同じ。
 * 同じ重みで何度も引くなら `createWeightedTable` を使い回す。
 */
export function weightedChoice<T>(
  rng: IGameRNG,
  items: readonly T[],
  weights: readonly number[],
): T {
  return createWeightedTable(items, weights).pick(rng);
}

/**
 * 重み付きで `count` 個を重複ありで選ぶ（ガチャの 10 連など。各回は独立）。
 * 乱数は `createWeightedTable` の 1 回分を `count` 回、先頭から順に消費する。
 */
export function weightedDrawMany<T>(
  rng: IGameRNG,
  items: readonly T[],
  weights: readonly number[],
  count: number,
): T[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`weightedDrawMany: count must be an integer >= 0 (got ${count})`);
  }
  const table = createWeightedTable(items, weights);
  return Array.from({ length: count }, () => table.pick(rng));
}
