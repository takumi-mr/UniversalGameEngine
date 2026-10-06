// extensions/shogi/ui/testing/ShogiBoard3DStub.ts
//
// 画面のテスト用の、3D の盤（ShogiBoard3D.vue）の代役。jsdom には WebGL がないので、同じ props を受けて
// 81 マス（data-index）と先手の持ち駒（data-hand）を DOM のボタンで並べ、押すと同じ cell / hand を返す。
// マスには選んでいる駒・行けるマス・ヒント・直前の手を class（selected / target / hint / last）で付ける。
//
// 使い方（*.vitest.ts）:
//   vi.mock("@engine/ext-shogi/ui/ShogiBoard3D.vue", async () => ({
//     default: (await import("@engine/ext-shogi/ui/testing/ShogiBoard3DStub")).ShogiBoard3DStub,
//   }));
import { defineComponent, h, type PropType } from "vue";
import type { HandCounts, ShogiBoardView, ShogiSide } from "@engine/ext-shogi/ui/three/Shogi3DUI";

const GLYPH: Record<number, string> = {
  1: "歩",
  2: "香",
  3: "桂",
  4: "銀",
  5: "金",
  6: "角",
  7: "飛",
  8: "玉",
  9: "と",
  10: "杏",
  11: "圭",
  12: "全",
  13: "馬",
  14: "龍",
};

export const ShogiBoard3DStub = defineComponent({
  name: "ShogiBoard3DStub",
  props: {
    board: { type: Array as PropType<readonly number[]>, required: true },
    hands: { type: Object as PropType<{ 1: HandCounts; "-1": HandCounts }>, required: true },
    showHands: { type: Object as PropType<{ 1: boolean; "-1": boolean }>, default: undefined },
    viewer: { type: Number as PropType<ShogiSide>, default: 1 },
    selected: { type: Object as PropType<ShogiBoardView["selected"]>, default: null },
    targets: { type: Array as PropType<readonly number[]>, default: () => [] },
    hint: { type: Object as PropType<ShogiBoardView["hint"]>, default: null },
    lastTo: { type: Number, default: undefined },
    compact: { type: Boolean, default: false },
  },
  emits: ["cell", "hand"],
  setup(props, { emit }) {
    return () => {
      const sel = props.selected;
      const hint = props.hint;
      const cells = props.board.map((v, i) =>
        h(
          "button",
          {
            "data-index": i,
            class: {
              cell: true,
              selected: sel?.from === i,
              target: props.targets.includes(i),
              hint: hint?.from === i || hint?.to === i,
              last: props.lastTo === i,
            },
            onClick: () => emit("cell", i),
          },
          v ? [h("span", { class: { piece: true, gote: v < 0 } }, GLYPH[Math.abs(v)])] : [],
        ),
      );
      const sente = props.hands[1] as Record<number, number>;
      const hand = [7, 6, 5, 4, 3, 2, 1]
        .filter((p) => (sente[p] ?? 0) > 0 && props.showHands?.[1] !== false)
        .map((p) =>
          h(
            "button",
            {
              "data-hand": p,
              class: {
                selected: sel?.piece === p,
                hint: hint?.from === undefined && hint?.piece === p,
              },
              onClick: () => emit("hand", 1, p),
            },
            GLYPH[p],
          ),
        );
      return h("div", { "data-test": "shogi-board-3d" }, [...cells, ...hand]);
    };
  },
});
