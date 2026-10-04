// extensions/twin-mirror/ui/TwinMirror.vitest.ts
// 画面の配線を検証する: ステージを選ぶ画面 → SELECT_STAGE、ボタン・キーで MOVE（キーは盤面にフォーカスがあるとき）、
// 1 手戻す・やり直す・ヒント、ヒントの向きを光らせる、解けたら星と次のステージ、観戦者は何も送らない。
import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import {
  createTwinMirrorRuleset,
  type TwinMirrorAction,
  type TwinMirrorState,
} from "@engine/ext-twin-mirror/rules/TwinMirrorRuleset";
import { TWIN_MIRROR_CATALOG } from "@engine/ext-twin-mirror/puzzles/catalog";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import { messagesFor } from "@/i18n";
import TwinMirror from "@engine/ext-twin-mirror/ui/TwinMirror.vue";

const ruleset = createTwinMirrorRuleset(TWIN_MIRROR_CATALOG);

function state(stageId?: string): TwinMirrorState {
  const s = ruleset.getInitialState(stageId ? { stageId } : {}, new MersenneTwisterRNG(1));
  s.status = "PLAYING";
  s.players = { "1": "me" };
  s.activePlayers = ["me"];
  return s;
}

/** 盤面はウィンドウでキーを受けるので、テストごとに外す */
const mounted: { unmount(): void }[] = [];
const mountAs = (s: TwinMirrorState, me: string | undefined = "me", hint?: TwinMirrorAction) => {
  const w = mount(TwinMirror, {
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
  (w.emitted("action") ?? []).map(([a]) => a as TwinMirrorAction);

/** キーはウィンドウで受ける（フォーカスが盤面の中か、どこにも無いとき） */
const press = async (w: ReturnType<typeof mountAs>, key: string) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  await w.vm.$nextTick();
};

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount());
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("TwinMirror.vue", () => {
  it("ステージを選ぶ画面: 難易度ごとに番号とおまかせが並び、押すと SELECT_STAGE", async () => {
    const w = mountAs(state());
    expect(w.findAll("[data-tier]").map((t) => t.attributes("data-tier"))).toEqual(
      TWIN_MIRROR_CATALOG.tiers.map((t) => t.id),
    );
    await w.get('[data-stage="intro-1"]').trigger("click");
    await w.get('[data-stage="random:expert"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "SELECT_STAGE", stageId: "intro-1", playerId: "me" },
      { type: "SELECT_STAGE", stageId: "random:expert", playerId: "me" },
    ]);
  });

  it("この部屋で解いたステージには星が付く", () => {
    const s = state();
    s.cleared = { "intro-1": 2 };
    const w = mountAs(s);
    expect(w.findAll('[data-stage="intro-1"] .tile-stars .on')).toHaveLength(2);
  });

  it("チャットなど盤面の外の入力欄にフォーカスがあるときはキーを取らない", async () => {
    const w = mountAs(state("intro-2"));
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    await press(w, "ArrowLeft");
    expect(sent(w)).toEqual([]);
  });

  it("盤面: コマとゴールを描き、ボタンとキーで MOVE、Z で UNDO", async () => {
    const s = state("intro-2");
    s.history = [s.pos!];
    s.moves = 1;
    const w = mountAs(s);
    expect(w.findAll(".cell.wall")).toHaveLength(1);
    expect(w.findAll(".cell.goal-a, .cell.goal-b")).toHaveLength(2);
    expect(w.text()).toContain("最短 4 手");

    await w.get('[data-test="move-left"]').trigger("click");
    await press(w, "ArrowDown");
    await press(w, "d");
    await press(w, "z");
    await w.get('[data-test="reset"]').trigger("click");
    await w.get('[data-test="hint"]').trigger("click");
    expect(sent(w)).toEqual([
      { type: "MOVE", direction: "left", playerId: "me" },
      { type: "MOVE", direction: "down", playerId: "me" },
      { type: "MOVE", direction: "right", playerId: "me" },
      { type: "UNDO", playerId: "me" },
      { type: "RESET", playerId: "me" },
      { type: "HINT", playerId: "me" },
    ]);
  });

  it("ヒントの向きのボタンを光らせ、B には鏡写しの矢印を出す", () => {
    const w = mountAs(state("intro-2"), "me", { type: "MOVE", direction: "left" });
    expect(w.get('[data-test="move-left"]').classes()).toContain("hinted");
    expect(w.get('[data-piece="a"] .arrow').classes()).toContain("left");
    expect(w.get('[data-piece="b"] .arrow').classes()).toContain("right");
  });

  it("行き止まりのヒントは案内を出す", () => {
    const s = state("intro-2");
    s.hint = "stuck";
    expect(mountAs(s).find('[data-test="stuck"]').exists()).toBe(true);
  });

  it("解けたら星を出し、次のステージへで次を選ぶ", async () => {
    const s = state("intro-1");
    s.solved = true;
    s.stars = 3;
    s.moves = 4;
    const w = mountAs(s);
    expect(w.findAll('[data-test="solved"] .big-stars .on')).toHaveLength(3);
    await w.get('[data-test="next"]').trigger("click");
    expect(sent(w)).toEqual([{ type: "SELECT_STAGE", stageId: "intro-2", playerId: "me" }]);
  });

  it("観戦者は何も送らない", async () => {
    const w = mountAs(state("intro-1"), "someone");
    await w.get('[data-test="move-left"]').trigger("click");
    await press(w, "ArrowDown");
    expect(sent(w)).toEqual([]);
  });
});
