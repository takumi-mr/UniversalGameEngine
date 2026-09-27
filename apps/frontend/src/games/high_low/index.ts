import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "high_low",
  category: "Card Games",
  component: () => import("@/components/game/HighLow.vue"),
});
