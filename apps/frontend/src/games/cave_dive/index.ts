import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "cave_dive",
  category: "Card Games",
  component: () => import("@/components/game/CaveDive.vue"),
});
