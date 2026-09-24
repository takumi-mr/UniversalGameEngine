import { defineGameUI } from "@/games/types";

export default defineGameUI({
  type: "cave_dive",
  category: "Card Games",
  component: () => import("@/components/game/CaveDive.vue"),
});
