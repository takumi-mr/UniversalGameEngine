import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "shogi_3d",
  category: "Board Games",
  component: () => import("@/components/game/Shogi3D.vue"),
});
