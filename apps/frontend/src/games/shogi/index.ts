import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "shogi",
  category: "Board Games",
  component: () => import("@/components/game/Shogi.vue"),
});
