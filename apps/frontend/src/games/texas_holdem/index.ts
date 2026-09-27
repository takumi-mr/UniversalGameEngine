import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "texas_holdem",
  category: "Card Games",
  component: () => import("@/components/game/TexasHoldem.vue"),
});
