// extensions/twin-mirror/ui/progress.ts
//
// ステージごとのいちばん良い星を、この端末（ブラウザ）に覚えておく。部屋をまたいで星を集めるため。
// localStorage が使えない環境では何も覚えない（部屋の state.cleared だけを使う）。

const STORAGE_KEY = "uge:twin_mirror:stars";

export type StarRecord = Record<string, number>;

export function loadStars(): StarRecord {
  try {
    // uge-audit-allow storage: このブラウザにクリアしたステージだけを覚える（この拡張機能のキーだけを読み書きする）
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, n]) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 3,
      ),
    ) as StarRecord;
  } catch {
    return {};
  }
}

/** 星を記録する（前より良いときだけ）。新しい記録を返す */
export function recordStars(record: StarRecord, stageId: string, stars: number): StarRecord {
  if ((record[stageId] ?? 0) >= stars) return record;
  const next = { ...record, [stageId]: stars };
  try {
    // uge-audit-allow storage: このブラウザにクリアしたステージだけを覚える（この拡張機能のキーだけを読み書きする）
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 保存できなくても遊べる
  }
  return next;
}
