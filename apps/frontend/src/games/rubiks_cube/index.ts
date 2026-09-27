import { defineGameUI } from "@engine/sdk/ui";

export default defineGameUI({
  type: "rubiks_cube",
  category: "Puzzles",
  component: () => import("@/components/game/RubiksCube.vue"),
});
