import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "wordle",
  category: "Puzzles",
  component: () => import("@/components/game/Wordle.vue"),
});
