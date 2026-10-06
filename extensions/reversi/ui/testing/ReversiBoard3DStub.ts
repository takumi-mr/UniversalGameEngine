// extensions/reversi/ui/testing/ReversiBoard3DStub.ts
//
// 画面のテスト用の、3D の盤（ReversiBoard3D.vue）の代役。jsdom には WebGL がないので、同じ props を受けて
// マス（data-x / data-y）を DOM のボタンで並べ、押すと同じ cell を返す。
// マスには置けるマス・ヒントを class（target / hint）で付ける。
//
// 使い方（*.vitest.ts）:
//   vi.mock("@engine/ext-reversi/ui/ReversiBoard3D.vue", async () => ({
//     default: (await import("@engine/ext-reversi/ui/testing/ReversiBoard3DStub")).ReversiBoard3DStub,
//   }));
import { defineComponent, h, type PropType } from "vue";
import type { ReversiCell, ReversiSide } from "@engine/ext-reversi/ui/three/ReversiUI";

export const ReversiBoard3DStub = defineComponent({
  name: "ReversiBoard3DStub",
  props: {
    board: { type: Array as PropType<readonly (readonly number[])[]>, required: true },
    viewer: { type: Number as PropType<ReversiSide>, default: 1 },
    targets: { type: Array as PropType<readonly ReversiCell[]>, default: () => [] },
    hint: { type: Object as PropType<ReversiCell | null>, default: null },
    compact: { type: Boolean, default: false },
  },
  emits: ["cell"],
  setup(props, { emit }) {
    return () =>
      h(
        "div",
        { "data-test": "reversi-board-3d" },
        props.board.flatMap((row, y) =>
          row.map((v, x) =>
            h(
              "button",
              {
                "data-x": x,
                "data-y": y,
                "data-color": v,
                class: {
                  cell: true,
                  target: props.targets.some((t) => t.x === x && t.y === y),
                  hint: props.hint?.x === x && props.hint?.y === y,
                },
                onClick: () => emit("cell", x, y),
              },
              v === 1 ? "●" : v === -1 ? "○" : "",
            ),
          ),
        ),
      );
  },
});
