import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "chess",
  category: "Board Games",
  component: () => import("@/components/game/Chess.vue"),
});
