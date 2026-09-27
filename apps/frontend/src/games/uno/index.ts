import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "uno",
  category: "Card Games",
  component: () => import("@/components/game/Uno.vue"),
});
