import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "tictactoe",
  category: "Board Games",
  component: () => import("@/components/game/TicTacToe.vue"),
});
