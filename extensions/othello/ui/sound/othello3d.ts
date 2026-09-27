import type { GameState, MoveAction } from "@engine/ext-othello/rules/Othello3DRuleset";
import { createOthelloSoundProfile } from "@engine/ext-othello/ui/sound/createOthelloSoundProfile";

// 3D オセロも 2D と同じ音源を使う
export default createOthelloSoundProfile<GameState, MoveAction>({
  placeActionType: "MOVE",
  baseUrl: "/sounds/othello",
});
