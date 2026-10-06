// extensions/go/ui/testing/GoBoard3DStub.ts
//
// 画面のテスト用の、3D の盤（GoBoard3D.vue）の代役。jsdom には WebGL がないので、同じ props を受けて
// 交点（data-index）を DOM のボタンで並べ、押すと同じ point を返す。
// 交点には打てる点・ヒントを class（playable / hint）で付ける。
//
// 使い方（*.vitest.ts）:
//   vi.mock("@engine/ext-go/ui/GoBoard3D.vue", async () => ({
//     default: (await import("@engine/ext-go/ui/testing/GoBoard3DStub")).GoBoard3DStub,
//   }));
import { defineComponent, h, type PropType } from "vue";
import type { GoSide } from "@engine/ext-go/ui/three/GoUI";

export const GoBoard3DStub = defineComponent({
  name: "GoBoard3DStub",
  props: {
    board: { type: Array as PropType<readonly number[]>, required: true },
    size: { type: Number, required: true },
    viewer: { type: Number as PropType<GoSide>, default: 1 },
    hint: { type: Number as PropType<number | null>, default: null },
    playable: { type: Array as PropType<readonly number[]>, default: () => [] },
    turn: { type: Number as PropType<GoSide>, default: 1 },
    compact: { type: Boolean, default: false },
  },
  emits: ["point"],
  setup(props, { emit }) {
    return () =>
      h(
        "div",
        { "data-test": "go-board-3d" },
        props.board.map((v, i) =>
          h(
            "button",
            {
              "data-index": i,
              "data-color": v,
              class: { point: true, playable: props.playable.includes(i), hint: props.hint === i },
              onClick: () => emit("point", i),
            },
            v === 1 ? "●" : v === -1 ? "○" : "",
          ),
        ),
      );
  },
});
