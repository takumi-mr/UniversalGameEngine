import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "logic_lab",
  category: "Puzzles",
  component: () => import("@/components/game/LogicLab.vue"),
});
