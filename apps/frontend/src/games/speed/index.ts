import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "speed",
  category: "Card Games",
  component: () => import("@/components/game/Speed.vue"),
});
