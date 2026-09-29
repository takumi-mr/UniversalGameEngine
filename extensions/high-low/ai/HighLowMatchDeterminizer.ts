import type { IAIStateDeterminizer, IGameRNG } from "@engine/sdk";
import { HighLowDeterminizer } from "@engine/ext-high-low/ai/HighLowDeterminizer";
import type { HighLowMatchState } from "@engine/ext-high-low/rules/HighLowMatchRuleset";

/** 見えないのは進行中のゲームの山札だけなので、そこを 1 ゲーム用の決定化で埋める */
export class HighLowMatchDeterminizer implements IAIStateDeterminizer<HighLowMatchState> {
  private readonly game = new HighLowDeterminizer();

  determinize(
    maskedState: HighLowMatchState,
    viewpointPlayerId: string,
    rng?: IGameRNG,
  ): HighLowMatchState {
    return {
      ...maskedState,
      game: this.game.determinize(maskedState.game, viewpointPlayerId, rng),
    };
  }
}
