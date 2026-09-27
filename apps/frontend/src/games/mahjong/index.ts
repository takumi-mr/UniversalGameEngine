import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "mahjong",
  category: "Board Games",
  component: () => import("@/components/game/Mahjong.vue"),
  sound: () => import("@/games/mahjong/sound"),
});
