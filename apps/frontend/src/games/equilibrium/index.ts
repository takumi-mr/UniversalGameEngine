import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "equilibrium",
  category: "Special",
  component: () => import("@/components/game/Equilibrium.vue"),
});
