// extensions/chess/ui/sound/chess.vitest.ts
// チェスの効果音: 駒を動かすと move、駒を取ると capture。MOVE 以外では鳴らさない。
import { describe, it, expect } from "vitest";
import type { SoundContext } from "@engine/sdk/ui";
import { ChessRuleset, type ChessState } from "@engine/ext-chess/rules/ChessRuleset";
import { MersenneTwisterRNG } from "@engine/shared/utils/MersenneTwisterRNG";
import profile from "@engine/ext-chess/ui/sound/chess";

const ctx: SoundContext = { myPlayerId: "white", mode: "live" };
const start = () => ChessRuleset.getInitialState({}, new MersenneTwisterRNG(1));
const withBoard = (state: ChessState, edit: (board: number[]) => void): ChessState => {
  const board = [...state.board];
  edit(board);
  return { ...state, board };
};

describe("チェスの効果音", () => {
  it("駒を動かすと move、取ると capture", () => {
    const prev = start();
    const moved = withBoard(prev, (b) => {
      b[36] = b[52]!;
      b[52] = 0;
    });
    expect(
      profile.onAction!({ type: "MOVE", from: 52, to: 36, playerId: "white" }, prev, moved, ctx),
    ).toBe("move");
    const captured = withBoard(prev, (b) => {
      b[8] = b[52]!;
      b[52] = 0;
    });
    expect(
      profile.onAction!({ type: "MOVE", from: 52, to: 8, playerId: "white" }, prev, captured, ctx),
    ).toBe("capture");
  });

  it("投了では鳴らさない。音源は同梱している", () => {
    const prev = start();
    expect(
      profile.onAction!({ type: "RESIGN", playerId: "white" }, prev, prev, ctx),
    ).toBeUndefined();
    expect(profile.se.move?.src).toBeTruthy();
    expect(profile.se.capture?.src).toBeTruthy();
  });
});
