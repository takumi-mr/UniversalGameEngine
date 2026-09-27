import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "hakoiri_musume",
  category: "Puzzles",
  component: () => import("@/components/game/HakoiriMusume.vue"),
});
