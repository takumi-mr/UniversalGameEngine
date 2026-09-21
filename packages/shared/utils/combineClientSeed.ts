// packages/shared/utils/combineClientSeed.ts
import { sha256 } from "@engine/shared/utils/crypto";

/**
 * 複数プレイヤーが JOIN 時に提出した seed を、決定的な1つの clientSeed に合成する。
 * 参加順（オブジェクトのキー挿入順）に依存しないよう playerId でソートしてから連結する。
 * baseSeed（部屋作成時に指定された、または自動生成された既存の clientSeed）も
 * 合成対象の1パーツとして混ぜる。他に貢献者がいなければ実質 sha256(baseSeed) に縮退する。
 */
export function combineClientSeed(baseSeed: string, contributions: Record<string, string>): string {
  const ids = Object.keys(contributions).sort();
  const parts = [baseSeed, ...ids.map((id) => `${id}:${contributions[id]}`)];
  return sha256(parts.join("|"));
}
