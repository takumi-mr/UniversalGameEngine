// extensions/nonogram/ui/stroke.ts
//
// 盤面のなぞり（ドラッグ）を MARK にする計算。画面から切り離して単体でテストする。
// - なぞりは押したマスから縦か横の一直線（最初に動いた向きに固定）
// - 押したマスが既に今の道具の印なら「消す」なぞり（その印のマスだけを消す）
// - そうでなければ「付ける」なぞり（押したマスと、なぞった先の何もしていないマスに付ける）
import { CROSSED, EMPTY, FILLED } from "@engine/ext-nonogram/rules/clues";
import type { CellRef, MarkKind } from "@engine/ext-nonogram/rules/NonogramRuleset";

export type Tool = "fill" | "cross";

export interface Stroke {
  start: CellRef;
  /** 道具（塗る / ×） */
  tool: Tool;
  /** 消すなぞりか */
  erase: boolean;
  /** 一直線の向き（まだ動いていなければ undefined） */
  axis?: "row" | "col";
  end: CellRef;
}

const TOOL_CHAR: Record<Tool, string> = { fill: FILLED, cross: CROSSED };

export function beginStroke(grid: readonly string[], start: CellRef, tool: Tool): Stroke {
  const erase = grid[start.row]?.[start.col] === TOOL_CHAR[tool];
  return { start, tool, erase, end: start };
}

/** なぞりを at まで伸ばす。最初に動いた向きに固定し、以後はその線の上に射影する */
export function extendStroke(stroke: Stroke, at: CellRef): Stroke {
  const { start } = stroke;
  let axis = stroke.axis;
  if (!axis) {
    if (at.row === start.row && at.col === start.col) return stroke;
    axis = Math.abs(at.col - start.col) >= Math.abs(at.row - start.row) ? "row" : "col";
  }
  const end = axis === "row" ? { row: start.row, col: at.col } : { row: at.row, col: start.col };
  return { ...stroke, axis, end };
}

/** なぞった線の上のマス（押したマスから順に） */
export function strokeLine(stroke: Stroke): CellRef[] {
  const { start, end } = stroke;
  const dr = Math.sign(end.row - start.row);
  const dc = Math.sign(end.col - start.col);
  const length = Math.max(Math.abs(end.row - start.row), Math.abs(end.col - start.col)) + 1;
  return Array.from({ length }, (_, i) => ({ row: start.row + dr * i, col: start.col + dc * i }));
}

/** なぞりで実際に変わるマスと印。変わるマスが無ければ undefined */
export function strokeAction(
  grid: readonly string[],
  stroke: Stroke,
): { cells: CellRef[]; mark: MarkKind } | undefined {
  const target = TOOL_CHAR[stroke.tool];
  const at = ({ row, col }: CellRef) => grid[row]?.[col];
  const cells = strokeLine(stroke).filter((cell, i) =>
    stroke.erase ? at(cell) === target : i === 0 ? at(cell) !== target : at(cell) === EMPTY,
  );
  if (!cells.length) return undefined;
  return { cells, mark: stroke.erase ? "clear" : stroke.tool };
}
