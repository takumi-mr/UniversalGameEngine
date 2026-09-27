import type { OthelloState, OthelloAction } from "@engine/ext-othello/rules/OthelloRuleset";
import { createOthelloSoundProfile } from "@engine/ext-othello/ui/sound/createOthelloSoundProfile";

export default createOthelloSoundProfile<OthelloState, OthelloAction>({
  placeActionType: "PLACE_PIECE",
  baseUrl: "/sounds/othello",
});
