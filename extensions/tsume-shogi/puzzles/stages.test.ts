// extensions/tsume-shogi/puzzles/stages.test.ts
// 組み込みの問題集の検査: 局面が正しい・ちょうどその手数で詰む・余詰が無い・駒が余らない・作意が探索の結果と同じ・
// ルールで作意どおりに指すと詰む・難易度の名前がそろっている。
import { describe, expect, test } from "bun:test";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";
import { analyze } from "@engine/ext-tsume-shogi/puzzles/analyze";
import {
  OU,
  PIECE_TOTALS,
  baseOf,
  isDeadSquare,
  isInCheck,
  yOf,
} from "@engine/ext-tsume-shogi/rules/board";
import { parseSfen, parseUsiMove } from "@engine/ext-tsume-shogi/rules/notation";
import {
  actionOf,
  createTsumeShogiRuleset,
  type TsumeState,
} from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import ja from "@engine/ext-tsume-shogi/locales/ja.json";
import en from "@engine/ext-tsume-shogi/locales/en.json";

const { tiers, stages } = TSUME_CATALOG;
const ruleset = createTsumeShogiRuleset(TSUME_CATALOG);

describe("詰将棋の問題集", () => {
  test("id は一意で、どの難易度にも問題があり、やさしい順に並ぶ", () => {
    expect(new Set(stages.map((s) => s.id)).size).toBe(stages.length);
    for (const t of tiers) expect(stages.some((s) => s.tier === t.id)).toBe(true);
    for (const s of stages) expect(tiers.map((t) => t.id)).toContain(s.tier);
    const order = stages.map((s) => tiers.findIndex((t) => t.id === s.tier));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  for (const s of stages) {
    const tier = tiers.find((t) => t.id === s.tier)!;
    test(`${s.id}: ちょうど ${tier.moves} 手で詰み、余詰・駒余りが無く、作意どおりに指すと詰む`, () => {
      const { board, hand } = parseSfen(s.sfen);
      // 局面: 玉方の玉が 1 枚、駒は 1 組の枚数以内、行き所のない駒が無い、はじめから王手していない
      expect(board.filter((v) => v === -OU).length).toBe(1);
      const used = [...hand];
      board.forEach((v, i) => {
        if (v === 0) return;
        if (Math.abs(v) !== OU) used[baseOf(Math.abs(v))]!++;
        expect(isDeadSquare(Math.abs(v), yOf(i), v > 0 ? 1 : -1)).toBe(false);
      });
      used.forEach((n, type) => expect(n).toBeLessThanOrEqual(PIECE_TOTALS[type]!));
      expect(isInCheck(board, -1)).toBe(false);

      const a = analyze(s.sfen, tier.moves);
      expect(a.exhausted).toBe(false);
      expect(a.moves).toBe(tier.moves);
      expect(a.unique).toBe(true);
      expect(a.noLeftover).toBe(true);
      expect(a.solution).toEqual(s.solution);

      let state: TsumeState = {
        ...ruleset.getInitialState({ stageId: s.id }, new MersenneTwisterRNG(1)),
        status: "PLAYING",
        players: { "1": "me" },
        activePlayers: ["me"],
      };
      for (let i = 0; i < s.solution.length; i += 2) {
        const action = { ...actionOf(parseUsiMove(s.solution[i]!)!), playerId: "me" };
        expect(ruleset.isValidAction(state, action)).toBe(true);
        state = ruleset.reduce(state, action, new MersenneTwisterRNG(1));
      }
      expect(state.record).toEqual(s.solution);
      expect(state.solved).toBe(true);
    });
  }

  test("全ロケールに難易度の名前がある", () => {
    for (const m of [ja.tsume_shogi, en.tsume_shogi]) {
      for (const t of tiers) expect(m.tiers).toHaveProperty(t.id);
    }
  });
});
