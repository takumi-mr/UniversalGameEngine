// extensions/one-stroke/ui/stroke.ts
//
// 盤面のなぞり（ドラッグ）で線をのばす・戻す計算。画面から切り離して単体でテストする。
// - なぞりは線のどこか（はじめはスタート）から始める。通ったマスから始めると、そこまで線が戻る
// - となりの空きマスへ入ると線がのび、1 つ前のマスへ入ると 1 マス戻る。通ったマスへ入るとそこまで戻る
// - 速くなぞってマスを飛ばしたときは、同じ行・列でまっすぐ空いていれば間のマスもまとめてのばす
// - 指を離したら、元の線と比べて DRAW（残すマスの数 + 続けるマス）を 1 つ作る
import { colOf, isOpen, neighbors, rowOf, type Grid } from "@engine/ext-one-stroke/rules/grid";

/** なぞり始め。線の上のマスでなければ（となりの空きマスなら 1 マスのばす）、それ以外は undefined */
export function beginTrace(g: Grid, path: readonly number[], cell: number): number[] | undefined {
  const at = path.indexOf(cell);
  if (at >= 0) return path.slice(0, at + 1);
  const end = path[path.length - 1];
  if (end !== undefined && neighbors(g, end).includes(cell)) return [...path, cell];
  return undefined;
}

/** なぞっている線を cell まで動かした線 */
export function traceTo(g: Grid, trace: readonly number[], cell: number): number[] {
  const end = trace[trace.length - 1]!;
  if (cell === end) return [...trace];
  const at = trace.indexOf(cell);
  if (at >= 0) return trace.slice(0, at + 1);
  if (neighbors(g, end).includes(cell)) return [...trace, cell];
  // マスを飛ばした: 同じ行・列で、間がすべて空いていればまとめてのばす
  const [er, ec, cr, cc] = [rowOf(g, end), colOf(g, end), rowOf(g, cell), colOf(g, cell)];
  if (er !== cr && ec !== cc) return [...trace];
  const step = er === cr ? Math.sign(cc - ec) : Math.sign(cr - er) * g.width;
  const between: number[] = [];
  for (let c = end + step; ; c += step) {
    if (!isOpen(g, c) || trace.includes(c)) return [...trace];
    between.push(c);
    if (c === cell) break;
  }
  return [...trace, ...between];
}

/** 元の線となぞった線から DRAW を作る。変わらなければ undefined */
export function traceAction(
  path: readonly number[],
  trace: readonly number[],
): { keep: number; cells: number[] } | undefined {
  let keep = 0;
  while (keep < path.length && keep < trace.length && path[keep] === trace[keep]) keep++;
  const cells = trace.slice(keep);
  if (keep === path.length && cells.length === 0) return undefined;
  return { keep: Math.max(1, keep), cells: keep === 0 ? trace.slice(1) : cells };
}
