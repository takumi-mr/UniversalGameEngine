import type { ReversiState, ReversiAction } from "@engine/ext-reversi/rules/ReversiRuleset";
import { createReversiSoundProfile } from "@engine/ext-reversi/ui/sound/createReversiSoundProfile";

export default createReversiSoundProfile<ReversiState, ReversiAction>({
  placeActionType: "PLACE_PIECE",
  baseUrl: "/sounds/reversi",
});
