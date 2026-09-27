import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "othello",
  category: "Board Games",
  component: () => import("@/components/game/Othello.vue"),
  sound: () => import("@/games/othello/sound"),
});
