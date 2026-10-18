// 解く道具（幅優先探索）。テストが全部のステージを解いて、解けること・最短手数が par と同じことを確かめる。
// ステージを作るときにも使う（盤を書いて solve し、手数が段に合っているかを見る）。
import { slideMoves, isSolved, type SlideStage } from "../rules";

/** 最短の手順（{ from, to } の列）。解けなければ undefined。maxStates を超えたら探すのをやめる */
export function solve(
  stage: SlideStage,
  stones: readonly number[],
  maxStates = 200_000,
): { from: number; to: number }[] | undefined {
  const key = (s: readonly number[]) => s.join(",");
  const start = [...stones].sort((a, b) => a - b);
  const prev = new Map<string, { parent: string; move: { from: number; to: number } } | null>([
    [key(start), null],
  ]);
  let frontier: number[][] = [start];
  while (frontier.length > 0 && prev.size < maxStates) {
    const next: number[][] = [];
    for (const current of frontier) {
      if (isSolved(stage, current)) {
        const path: { from: number; to: number }[] = [];
        for (let k = key(current); prev.get(k); k = prev.get(k)!.parent)
          path.unshift(prev.get(k)!.move);
        return path;
      }
      for (const move of slideMoves(stage, current)) {
        const after = current.map((s) => (s === move.from ? move.to : s)).sort((a, b) => a - b);
        const k = key(after);
        if (prev.has(k)) continue;
        prev.set(k, { parent: key(current), move });
        next.push(after);
      }
    }
    frontier = next;
  }
  return undefined;
}
