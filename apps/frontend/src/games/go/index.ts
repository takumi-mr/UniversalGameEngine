import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "go",
  category: "Board Games",
  component: () => import("@/components/game/Go.vue"),
});
