// extensions/tsume-shogi/rules/TsumeShogiRuleset.test.ts
import { describe, expect, test } from "bun:test";
import {
  actionOf,
  createTsumeShogiRuleset,
  replay,
  starsFor,
  type TsumeAction,
  type TsumeState,
} from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import { KI, checkingMoves, legalMoves } from "@engine/ext-tsume-shogi/rules/board";
import { formatUsiMove, parseUsiMove } from "@engine/ext-tsume-shogi/rules/notation";
import { randomStageId } from "@engine/ext-tsume-shogi/rules/catalog";
import { TSUME_CATALOG } from "@engine/ext-tsume-shogi/puzzles/catalog";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";

const ruleset = createTsumeShogiRuleset(TSUME_CATALOG);
const rng = () => new MersenneTwisterRNG(7);
const MATE3 = TSUME_CATALOG.stages.find((s) => s.tier === "mate3")!;

function playing(stageId?: string): TsumeState {
  return {
    ...ruleset.getInitialState(stageId ? { stageId } : {}, rng()),
    status: "PLAYING",
    players: { "1": "me" },
    activePlayers: ["me"],
  };
}

/** 検証してから当てる（通らなければ例外） */
function act(state: TsumeState, action: TsumeAction): TsumeState {
  const a = { ...action, playerId: "me" };
  if (!ruleset.isValidAction(state, a)) {
    throw new Error(
      `invalid: ${JSON.stringify(action)} ${JSON.stringify(ruleset.explainInvalidAction?.(state, a))}`,
    );
  }
  return ruleset.reduce(state, a, rng());
}

const usiAction = (usi: string) => actionOf(parseUsiMove(usi)!);
/** 頭金（1 二に金を打つ） */
const HEAD_GOLD: TsumeAction = { type: "DROP", piece: KI, to: 17 };

describe("詰将棋のルール", () => {
  test("問題を選ぶまでは指せない。選ぶと局面と玉方の持ち駒（残り全部）が並ぶ", () => {
    let s = playing();
    expect(s.stage).toBeNull();
    expect(ruleset.isValidAction(s, { ...HEAD_GOLD, playerId: "me" })).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, { ...HEAD_GOLD, playerId: "me" })).toEqual({
      code: "NO_STAGE",
    });
    s = act(s, { type: "SELECT_STAGE", stageId: "intro-1" });
    expect(s.stage).toMatchObject({ id: "intro-1", tier: "mate1", moves: 1 });
    expect(s.hands[1][KI]).toBe(1);
    expect(s.hands[-1][KI]).toBe(3);
    expect(
      ruleset.isValidAction(s, { type: "SELECT_STAGE", stageId: "nope", playerId: "me" }),
    ).toBe(false);
  });

  test("王手でない手は指せない（理由は NOT_CHECK）。王手で詰めばクリアで ★3", () => {
    let s = playing("intro-1");
    const quiet: TsumeAction = { type: "DROP", piece: KI, to: 40 };
    expect(ruleset.isValidAction(s, { ...quiet, playerId: "me" })).toBe(false);
    expect(ruleset.explainInvalidAction?.(s, { ...quiet, playerId: "me" })).toEqual({
      code: "NOT_CHECK",
    });
    s = act(s, HEAD_GOLD);
    expect(s.solved).toBe(true);
    expect(s.stars).toBe(3);
    expect(s.record).toEqual(["G*1b"]);
    expect(s.cleared).toEqual({ "intro-1": 3 });
    expect(ruleset.explainInvalidAction?.(s, { ...HEAD_GOLD, playerId: "me" })).toEqual({
      code: "ALREADY_SOLVED",
    });
    // 解いても部屋は終わらない
    expect(ruleset.checkWinCondition(s).isFinished).toBe(false);
  });

  test("作意どおりに指すと、玉方は作意の応手を指して詰む", () => {
    let s = playing(MATE3.id);
    for (let i = 0; i < MATE3.solution.length; i += 2) {
      s = act(s, usiAction(MATE3.solution[i]!));
    }
    expect(s.record).toEqual(MATE3.solution);
    expect(s.solved).toBe(true);
  });

  test("詰まない王手を続けると、手数を使い切って失敗。1 手戻すとやり直せる", () => {
    let s = playing(MATE3.id);
    const first = MATE3.solution[0]!;
    // 作意でない王手（どれも 3 手では詰まない。余詰が無いので）
    const wrong = checkingMoves(replay(s.stage!.sfen, [])).find((m) => formatUsiMove(m) !== first);
    if (!wrong) return; // 王手が 1 つしかない問題なら確かめられない
    s = act(s, actionOf(wrong));
    expect(s.record.length).toBe(2);
    expect(s.solved).toBe(false);
    // 玉方の応手は合法手
    const afterAttack = replay(s.stage!.sfen, s.record.slice(0, 1));
    expect(legalMoves(afterAttack).map(formatUsiMove)).toContain(s.record[1]);
    // 残りの王手を指しても詰まない → 失敗
    if (!s.failed) {
      const next = checkingMoves(replay(s.stage!.sfen, s.record))[0]!;
      s = act(s, actionOf(next));
      if (!s.solved) expect(s.failed).not.toBeNull();
    }
    if (s.failed) {
      expect(ruleset.explainInvalidAction?.(s, { ...HEAD_GOLD, playerId: "me" })).toEqual({
        code: "FAILED",
      });
      const hinted = act(s, { type: "HINT" });
      expect(hinted.hint).toEqual({ undo: true });
    }
    // 戻すと初手の前まで戻れる
    while (s.record.length) s = act(s, { type: "UNDO" });
    expect(s.failed).toBeNull();
    expect(s.board).toEqual(playing(MATE3.id).board);
  });

  test("ヒントは作意の次の手。使うと星が減る", () => {
    let s = playing(MATE3.id);
    s = act(s, { type: "HINT" });
    expect(s.hint).toEqual({ move: MATE3.solution[0] });
    expect(s.hintsUsed).toBe(1);
    s = act(s, usiAction(MATE3.solution[0]!));
    expect(s.hint).toBeNull();
    s = act(s, { type: "HINT" });
    expect(s.hint).toEqual({ move: MATE3.solution[2] });
    s = act(s, usiAction(MATE3.solution[2]!));
    expect(s.solved).toBe(true);
    expect(s.stars).toBe(starsFor(2));
    expect(starsFor(0)).toBe(3);
    expect(starsFor(1)).toBe(2);
  });

  test("やり直すと、はじめの局面に戻る", () => {
    let s = playing(MATE3.id);
    s = act(s, usiAction(MATE3.solution[0]!));
    s = act(s, { type: "RESET" });
    expect(s.record).toEqual([]);
    expect(s.board).toEqual(playing(MATE3.id).board);
    expect(ruleset.isValidAction(s, { type: "RESET", playerId: "me" })).toBe(false);
  });

  test("おまかせは、その難易度の問題を（ときどき左右を入れ替えて）出す。同じシードなら同じ", () => {
    const id = randomStageId("mate3");
    const a = ruleset.reduce(
      playing(),
      { type: "SELECT_STAGE", stageId: id, playerId: "me" },
      rng(),
    );
    const b = ruleset.reduce(
      playing(),
      { type: "SELECT_STAGE", stageId: id, playerId: "me" },
      rng(),
    );
    expect(a.stage).toEqual(b.stage);
    expect(a.stage).toMatchObject({ id, tier: "mate3", moves: 3 });
    // 作意で詰む
    let s: TsumeState = a;
    const solution = a.solution!.value;
    for (let i = 0; i < solution.length; i += 2) s = act(s, usiAction(solution[i]!));
    expect(s.solved).toBe(true);
    expect(s.cleared).toEqual({});
    // 左右を入れ替えた問題も出る
    const sfens = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const r = ruleset.reduce(
        playing(),
        { type: "SELECT_STAGE", stageId: randomStageId("mate1"), playerId: "me" },
        new MersenneTwisterRNG(seed),
      );
      sfens.add(r.stage!.sfen);
    }
    const originals = new Set(TSUME_CATALOG.stages.map((st) => st.sfen));
    expect([...sfens].some((sf) => !originals.has(sf))).toBe(true);
  });

  test("合法手: 問題の選択と、王手になる手だけ", () => {
    const s = playing("intro-1");
    const legal = ruleset.getLegalActions(s, "me");
    const moves = legal.filter((a) => a.type === "MOVE" || a.type === "DROP");
    expect(moves.length).toBe(checkingMoves(replay(s.stage!.sfen, [])).length);
    for (const a of legal) expect(ruleset.isValidAction(s, a)).toBe(true);
    expect(legal.some((a) => a.type === "HINT")).toBe(true);
    expect(legal.some((a) => a.type === "UNDO")).toBe(false);
  });

  test("作意は Secret（誰にも見せない）", () => {
    const s = playing("intro-1");
    expect(s.solution).toMatchObject({ __isSecret: true, visibleTo: [] });
  });
});
