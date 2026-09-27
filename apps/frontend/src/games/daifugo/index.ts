import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "daifugo",
  category: "Card Games",
  component: () => import("@/components/game/Daifugo/Daifugo.vue"),
});
