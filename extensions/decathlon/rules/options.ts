// Decathlon の作成時オプションの検証（GameDefinition.createOptions）
import { resolveSubGame, type OptionValidator } from "@engine/sdk";

/** 種目プール: ホストに登録済みのゲームタイプの配列（1〜20 個） */
export const gameTypeListOption: OptionValidator = (v) => {
  if (!Array.isArray(v) || v.length === 0 || v.length > 20) return undefined;
  const ok = v.every((t) => typeof t === "string" && resolveSubGame(t) !== undefined);
  return ok ? v : undefined;
};
