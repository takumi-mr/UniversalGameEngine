import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "sudoku",
  category: "Puzzles",
  component: () => import("@/components/game/Sudoku.vue"),
});
