import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { createPinia, setActivePinia } from "pinia";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import type { BaseGameAction } from "@engine/sdk";
import AnalysisPanel from "@/components/replay/AnalysisPanel.vue";
import { API_BASE_URL } from "@/config";
import en from "@/i18n/locales/en.json";

// jsdom には ResizeObserver がない（Vuetify の読み込み中表示が使う）
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const place = (index: number, playerId = "p1") =>
  ({ type: "PLACE", index, playerId }) as BaseGameAction;

// 3 局面の線: n0 →(p1:0)→ n1 →(p2:1)→ n2
const line = [
  { id: "n0", action: null },
  { id: "n1", action: place(0) },
  { id: "n2", action: place(1, "p2") },
];

/** 評価器ごとの答え: 内蔵 AI は 0 が最善、ボットは 2 が最善（n0 で最善手が分かれる） */
const answers: Record<string, Record<string, [number, number][]>> = {
  builtin: {
    n0: [
      [0, 0.7],
      [2, 0.4],
    ],
    n1: [[1, 0.5]],
  },
  "bot:b1": {
    n0: [
      [2, 0.9],
      [0, 0.3],
    ],
    n1: [[1, 0.6]],
  },
};

const requests: { evaluator: string; steps: number[] }[] = [];

function fakeFetch(url: string, init?: RequestInit): Promise<Response> {
  const json = (body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  if (url === `${API_BASE_URL}/bots?gameType=tictactoe`) {
    return json({
      bots: [
        { id: "b1", name: "AZ", online: true, evaluator: true },
        { id: "b2", name: "Offline", online: false, evaluator: false },
      ],
    });
  }
  if (url === `${API_BASE_URL}/replays/r1/analyze`) {
    const body = JSON.parse(String(init?.body)) as {
      evaluator: string;
      positions: { step: number }[];
    };
    requests.push({ evaluator: body.evaluator, steps: body.positions.map((p) => p.step) });
    const actor = (step: number) => (step === 0 ? "p1" : "p2");
    return json({
      results: body.positions.map(({ step }) => ({
        ok: true,
        terminal: false,
        supported: true,
        actor: actor(step),
        moves: answers[body.evaluator]![`n${step}`]!.map(([index, value]) => ({
          action: place(index, actor(step)),
          value,
          visits: 10,
        })),
      })),
    });
  }
  return Promise.reject(new Error(`unexpected ${url}`));
}

function mountPanel(currentId = "n0") {
  return mount(AnalysisPanel, {
    props: {
      recordId: "r1",
      gameType: "tictactoe",
      line,
      currentId,
      positionOfNode: (id: string) => ({ step: Number(id.slice(1)) }),
      resetKey: 1,
    },
    global: {
      plugins: [
        createVuetify({ components, directives }),
        createI18n({ legacy: false, locale: "en", messages: { en } }),
      ],
    },
  });
}

describe("AnalysisPanel", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    requests.length = 0;
    vi.stubGlobal("fetch", vi.fn(fakeFetch));
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("評価を受け付けるボットを評価器に足し、評価器ごとに並列で解析して比べる", async () => {
    const wrapper = mountPanel();
    await flushPromises();
    // 選択肢は内蔵 AI + 評価を受け付けているオンラインのボットだけ
    const chips = () => wrapper.findAll(".evaluator");
    expect(chips().map((c) => c.text())).toEqual(["Built-in AI", "🤖 AZ"]);
    // 最後の 1 つは外せない
    expect(chips()[0]!.attributes("disabled")).toBeDefined();

    await chips()[1]!.trigger("click");
    await wrapper.find(".analysis-head .v-btn").trigger("click");
    await flushPromises();

    // 評価器ごとに 1 回ずつ（最後の局面は手が無いので送らない）
    expect(requests).toEqual([
      { evaluator: "builtin", steps: [0, 1] },
      { evaluator: "bot:b1", steps: [0, 1] },
    ]);
    // 凡例は 2 つ、主は最初に選んだ内蔵 AI
    expect(wrapper.findAll(".legend-item").map((l) => l.text())).toEqual([
      "Built-in AI main",
      "AZ",
    ]);
    expect(wrapper.findAll("polyline.trend").length).toBe(2);
    // n0 では最善手が分かれる（内蔵 AI は 0、ボットは 2）
    expect(wrapper.find(".disagree").exists()).toBe(true);
    expect(wrapper.find(".summary").text()).toContain("Positions where the best move differs: 1");
    const rows = wrapper.findAll(".compare tbody tr");
    expect(rows.map((r) => r.findAll("td.num").map((td) => td.text()))).toEqual([
      ["70%#1", "30%#2"],
      ["40%#2", "90%#1"],
    ]);
    // 指した手（0）に印
    expect(rows[0]!.classes()).toContain("played");

    // 凡例を押すと主が変わり、表がその評価器の順になる
    await wrapper.findAll(".legend-item")[1]!.trigger("click");
    expect(wrapper.findAll(".compare tbody tr").map((r) => r.findAll("td.num")[0]!.text())).toEqual(
      ["90%#1", "30%#2"],
    );
  });

  it("候補手の行を押すとその手で分岐する（play を出す）", async () => {
    const wrapper = mountPanel();
    await flushPromises();
    await wrapper.find(".analysis-head .v-btn").trigger("click");
    await flushPromises();
    await wrapper.findAll(".compare tbody tr")[1]!.trigger("click");
    expect(wrapper.emitted("play")?.[0]).toEqual([place(2)]);
  });
});
