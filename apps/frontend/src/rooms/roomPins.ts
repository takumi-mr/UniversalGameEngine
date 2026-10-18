// プライベートの部屋の PIN を、入るときに使えるようにタブの中だけで覚えておく（sessionStorage）。
// 部屋の一覧で入力した PIN を対局画面の join-game に渡し、再接続でも同じ PIN で入り直す。
// 着席した後はサーバーが PIN 無しで入れるので、タブを閉じて消えても困らない
const key = (gameId: string) => `uge-room-pin:${gameId}`;

export function rememberRoomPin(gameId: string, pin: string): void {
  try {
    sessionStorage.setItem(key(gameId), pin.trim());
  } catch {
    // 使えない環境（プライベートブラウズの制限など）では覚えない。入るたびに聞く
  }
}

export function recallRoomPin(gameId: string): string | undefined {
  try {
    return sessionStorage.getItem(key(gameId)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function forgetRoomPin(gameId: string): void {
  try {
    sessionStorage.removeItem(key(gameId));
  } catch {
    // 何もしない
  }
}

/** 入力された PIN の形（6 桁の数字。前後の空白は無視） */
export const isPinShaped = (pin: string): boolean => /^\d{6}$/.test(pin.trim());
