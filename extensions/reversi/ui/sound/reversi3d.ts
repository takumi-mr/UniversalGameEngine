import type { GameState, MoveAction } from "@engine/ext-reversi/rules/Reversi3DRuleset";
import { createReversiSoundProfile } from "@engine/ext-reversi/ui/sound/createReversiSoundProfile";

// 3D リバーシも 2D と同じ音源を使う
export default createReversiSoundProfile<GameState, MoveAction>({
  placeActionType: "MOVE",
  baseUrl: "/sounds/reversi",
});
