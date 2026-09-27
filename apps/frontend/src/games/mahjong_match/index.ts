import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "mahjong_match",
  category: "Board Games",
  component: () => import("@/components/game/MahjongMatch.vue"),
  sound: () => import("@/games/mahjong_match/sound"),
});
