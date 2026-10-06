// extensions/chess/ui/testing/ChessBoard3DStub.ts
//
// 画面のテスト用の、3D の盤（ChessBoard3D.vue）の代役。jsdom には WebGL がないので、同じ props を受けて
// 64 マス（data-index）を DOM のボタンで並べ、押すと同じ cell を返す。
// マスには選んでいる駒・行けるマス・ヒント・チェックを class（selected / target / hint / check）で付ける。
//
// 使い方（*.vitest.ts）:
//   vi.mock("@engine/ext-chess/ui/ChessBoard3D.vue", async () => ({
//     default: (await import("@engine/ext-chess/ui/testing/ChessBoard3DStub")).ChessBoard3DStub,
//   }));
import { defineComponent, h, type PropType } from "vue";
import type { ChessBoardView, ChessSide } from "@engine/ext-chess/ui/three/Chess3DUI";

export const ChessBoard3DStub = defineComponent({
  name: "ChessBoard3DStub",
  props: {
    board: { type: Array as PropType<readonly number[]>, required: true },
    viewer: { type: Number as PropType<ChessSide>, default: 1 },
    selected: { type: Number as PropType<number | null>, default: null },
    targets: { type: Array as PropType<readonly number[]>, default: () => [] },
    hint: { type: Object as PropType<ChessBoardView["hint"]>, default: null },
    check: { type: Number as PropType<number | null>, default: null },
    compact: { type: Boolean, default: false },
  },
  emits: ["cell"],
  setup(props, { emit }) {
    return () =>
      h(
        "div",
        { "data-test": "chess-board-3d" },
        props.board.map((v, i) =>
          h(
            "button",
            {
              "data-index": i,
              "data-piece": v,
              class: {
                cell: true,
                selected: props.selected === i,
                target: props.targets.includes(i),
                hint: props.hint?.from === i || props.hint?.to === i,
                check: props.check === i,
              },
              onClick: () => emit("cell", i),
            },
            v ? String(v) : "",
          ),
        ),
      );
  },
});
