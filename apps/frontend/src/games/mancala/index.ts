import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "mancala",
  category: "Board Games",
  component: () => import("@/components/game/Mancala.vue"),
});
