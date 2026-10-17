// packages/extension-builder/playground/analysis/format.ts
// 「解析」タブの数の書き方
import type { Distribution, HistogramBin } from "@engine/shared/analysis/stats";

export const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

export const num = (v: number, digits = 1): string =>
  Number.isInteger(v) ? v.toLocaleString() : v.toFixed(digits);

export const pValue = (p: number): string => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));

export const signed = (v: number, digits = 2): string => `${v >= 0 ? "+" : ""}${v.toFixed(digits)}`;

/** ヒストグラムの階級を棒グラフの棒にする */
export function histogramBars(d: Distribution): { label: string; value: number; text: string }[] {
  return d.histogram.map((b: HistogramBin) => ({
    label: b.from === b.to ? num(b.from) : `${num(b.from)}–${num(b.to)}`,
    value: b.count,
    text: `${b.count} (${pct(d.n === 0 ? 0 : b.count / d.n)})`,
  }));
}
