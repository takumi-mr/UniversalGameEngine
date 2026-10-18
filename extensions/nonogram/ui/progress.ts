// extensions/nonogram/ui/progress.ts
//
// 解いた問題とベストタイムを、この端末（ブラウザ）に覚えておく。部屋をまたいで「集めた絵」を出すため。
// localStorage が使えない環境（プライベートウィンドウなど）では何も覚えない（部屋の state.cleared だけを使う）。

const STORAGE_KEY = "uge:nonogram:progress";

export interface NonogramProgress {
  /** 解いた、用意した問題の id */
  cleared: string[];
  /** 問題 id（おまかせは `random:<難易度>`）→ ベストタイム（ミリ秒） */
  best: Record<string, number>;
}

const empty = (): NonogramProgress => ({ cleared: [], best: {} });

export function loadProgress(): NonogramProgress {
  try {
    // uge-audit-allow storage: このブラウザにクリアしたステージだけを覚える（この拡張機能のキーだけを読み書きする）
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return empty();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return empty();
    const { cleared, best } = parsed as Partial<NonogramProgress>;
    return {
      cleared: Array.isArray(cleared) ? cleared.filter((id) => typeof id === "string") : [],
      best:
        typeof best === "object" && best !== null
          ? Object.fromEntries(
              Object.entries(best).filter(([, ms]) => typeof ms === "number" && ms > 0),
            )
          : {},
    };
  } catch {
    return empty();
  }
}

/** 解いたことを記録する。新しいベストなら true */
export function recordClear(
  progress: NonogramProgress,
  puzzleId: string,
  elapsedMs: number,
  isPicture: boolean,
): { progress: NonogramProgress; newBest: boolean } {
  const previous = progress.best[puzzleId];
  const newBest = previous === undefined || elapsedMs < previous;
  const next: NonogramProgress = {
    cleared:
      isPicture && !progress.cleared.includes(puzzleId)
        ? [...progress.cleared, puzzleId]
        : progress.cleared,
    best: newBest ? { ...progress.best, [puzzleId]: elapsedMs } : progress.best,
  };
  try {
    // uge-audit-allow storage: このブラウザにクリアしたステージだけを覚える（この拡張機能のキーだけを読み書きする）
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 保存できなくても遊べる
  }
  return { progress: next, newBest };
}

/** ミリ秒を m:ss にする */
export function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
