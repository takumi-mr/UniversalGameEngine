// extensions/chess/ui/sound/chess.ts
//
// チェスの効果音: 駒を動かすと木の盤に置く音、駒を取ったら重い音。開始・手番・勝敗の音はホストの共通音が鳴らす。
// 音源は ui/assets/sounds/（Kenney の CC0 素材。一覧は同じディレクトリの README.md）
import { defineSoundProfile } from "@engine/sdk/ui";
import type { ChessAction, ChessState } from "@engine/ext-chess/rules/ChessRuleset";
import moveUrl from "@engine/ext-chess/ui/assets/sounds/move.ogg?url&no-inline";
import captureUrl from "@engine/ext-chess/ui/assets/sounds/capture.ogg?url&no-inline";

const pieceCount = (state: ChessState) => state.board.filter((v) => v !== 0).length;

export default defineSoundProfile<ChessState, ChessAction>({
  se: {
    move: { src: moveUrl, cooldownMs: 40 },
    capture: { src: captureUrl, cooldownMs: 40 },
  },
  onAction(action, prev, next) {
    if (action.type !== "MOVE") return undefined;
    // 盤の駒が減った = 取った（アンパッサンも含む）
    return pieceCount(next) < pieceCount(prev) ? "capture" : "move";
  },
});
