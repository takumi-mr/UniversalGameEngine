import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "logic_circuit",
  category: "Special",
  component: () => import("@/components/game/LogicLab.vue"),
});
