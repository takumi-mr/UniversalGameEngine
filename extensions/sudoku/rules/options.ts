// 数独の作成時オプションの検証（GameDefinition.createOptions）
import type { OptionValidator } from "@engine/sdk";

const isCell = (v: unknown): boolean =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 9;

/** 9×9 の整数（0〜9。0 は空きマス）の盤面 */
export const sudokuBoardOption: OptionValidator = (v) => {
  if (!Array.isArray(v) || v.length !== 9) return undefined;
  const ok = v.every((row) => Array.isArray(row) && row.length === 9 && row.every(isCell));
  return ok ? v : undefined;
};
