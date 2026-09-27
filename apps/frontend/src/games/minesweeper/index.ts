import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "minesweeper",
  category: "Puzzles",
  component: () => import("@/components/game/Minesweeper.vue"),
});
