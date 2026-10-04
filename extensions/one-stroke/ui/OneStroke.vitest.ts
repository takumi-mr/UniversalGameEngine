// extensions/one-stroke/ui/OneStroke.vitest.ts
// 画面の配線を検証する: ステージを選ぶ画面 → SELECT_STAGE、マスを押すと DRAW（となりなら 1 マスのばす・
// 線の上なら戻す）、キーで DRAW、1 マス戻す・やり直す・ヒント、ヒントのマスを光らせる、解けたら星と次へ、
// 観戦者は何も送らない。
import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  createOneStrokeRuleset,
  type OneStrokeAction,
  type OneStrokeState,
} from "@engine/ext-one-stroke/rules/OneStrokeRuleset";
import { ONE_STROKE_CATALOG } from "@engine/ext-one-stroke/puzzles/catalog";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import OneStroke from "@engine/ext-one-stroke/ui/OneStroke.vue";

const ruleset = createOneStrokeRuleset(ONE_STROKE_CATALOG);

function state(stageId?: string, path?: number[]): OneStrokeState {
  const s = ruleset.getInitialState(stageId ? { stageId } : {}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { "1": "me" };
  s.activePlayers = ["me"];
  if (path) s.path = path;
  return s;
}

/** 盤面はウィンドウでキーを受けるので、テストごとに外す */
const mounted: { unmount(): void }[] = [];
const mountAs = (s: OneStrokeState, me: string | undefined = "me", hint?: OneStrokeAction) => {
  const w = mount(OneStroke, {
    attachTo: document.body,
    props: { state: s, myPlayerId: me, hint },
    global: {
      plugins: [createI18n({ legacy: false, locale: "ja", messages: { ja: messagesFor("ja") } })],
    },
  });
  mounted.push(w);
  return w;
};

const sent = (w: ReturnType<typeof mountAs>) =>
  (w.emitted("action") ?? []).map(([a]) => a as OneStrokeAction);

/** マスを押して離す（jsdom には elementFromPoint が無いので、押したマスだけのなぞり） */
async function tap(w: ReturnType<typeof mountAs>, index: number) {
  await w.get(`[data-index="${index}"]`).trigger("pointerdown", { button: 0 });
  window.dispatchEvent(new Event("pointerup"));
  await w.vm.$nextTick();
}

const press = async (w: ReturnType<typeof mountAs>, key: string) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  await w.vm.$nextTick();
};

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  localStorage.clear();
  document.body.innerHTML = "";
});

// intro-1（3×3、まんなかが通れない）
// 0 1 2
// 3 # 5
// 6 7 8

describe("OneStroke.vue", () => {
  it("ステージを選ぶ画面: 難易度ごとに番号とおまかせが並び、押すと SELECT_STAGE", async () => {
    const w = mountAs(state());
    expect(w.findAll("[data-tier]").map((t) => t.attributes("data-tier"))).toEqual(
      ONE_STROKE_CATALOG.tiers.map((t) => t.id),
    );
    await w.get('[data-stage="intro-1"]').trigger("click");
    await w.get('[data-stage="random:expert"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "SELECT_STAGE", stageId: "intro-1", playerId: "me" },
      { type: "SELECT_STAGE", stageId: "random:expert", playerId: "me" },
    ]);
  });

  it("盤面: 通れないマスを描き、となりのマスで 1 マスのばし、線の上のマスで戻す", async () => {
    const w = mountAs(state("intro-1", [0, 1, 2]));
    expect(w.findAll(".cell.block")).toHaveLength(1);
    expect(w.findAll(".cell.visited")).toHaveLength(3);
    expect(w.text()).toContain("3 / 8 マス");
    await tap(w, 5);
    await tap(w, 1);
    // 離れたマスは何もしない
    await tap(w, 6);
    expect(sent(w)).toEqual([
      { type: "DRAW", keep: 3, cells: [5], playerId: "me" },
      { type: "DRAW", keep: 2, cells: [], playerId: "me" },
    ]);
  });

  it("キー: 矢印でのばす・1 つ前の向きで戻す、Z で 1 マス戻す。ボタンで戻す・やり直す・ヒント", async () => {
    const w = mountAs(state("intro-1", [0, 1]));
    await press(w, "ArrowRight");
    await press(w, "ArrowLeft");
    await press(w, "ArrowDown"); // 下は通れないマス
    await press(w, "z");
    await w.get('[data-test="undo"]').trigger("click");
    await w.get('[data-test="reset"]').trigger("click");
    await w.get('[data-test="hint"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "DRAW", keep: 2, cells: [2], playerId: "me" },
      { type: "DRAW", keep: 1, cells: [], playerId: "me" },
      { type: "DRAW", keep: 1, cells: [], playerId: "me" },
      { type: "DRAW", keep: 1, cells: [], playerId: "me" },
      { type: "RESET", playerId: "me" },
      { type: "HINT", playerId: "me" },
    ]);
  });

  it("ヒントのマスを光らせる（のばす先 / 戻る先）", () => {
    const s = state("intro-1", [0, 1, 2]);
    s.hint = { next: 5 };
    expect(mountAs(s).get('[data-index="5"]').classes()).toContain("hint");
    const back = state("intro-1", [0, 1, 2]);
    back.hint = { back: 1 };
    const w = mountAs(back);
    expect(w.get('[data-index="0"]').classes()).toContain("hint");
    expect(w.find('[data-test="hint-back"]').exists()).toBe(true);
    // ヘルプの図解の hint（DRAW）
    const help = mountAs(state("intro-1"), "me", { type: "DRAW", keep: 1, cells: [3] });
    expect(help.get('[data-index="3"]').classes()).toContain("hint");
  });

  it("解けたら星を出し、次のステージへで次を選ぶ", async () => {
    const s = state("intro-1", [0, 3, 6, 7, 8, 5, 2, 1]);
    s.solved = true;
    s.stars = 2;
    const w = mountAs(s);
    expect(w.findAll('[data-test="solved"] .stars .on')).toHaveLength(2);
    await w.get('[data-test="next"]').trigger("click");
    expect(sent(w)).toEqual([{ type: "SELECT_STAGE", stageId: "intro-2", playerId: "me" }]);
  });

  it("観戦者は何も送らない", async () => {
    const w = mountAs(state("intro-1"), "someone");
    await tap(w, 1);
    await press(w, "ArrowRight");
    expect(sent(w)).toEqual([]);
  });
});
