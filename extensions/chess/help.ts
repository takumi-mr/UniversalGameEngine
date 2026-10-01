// extensions/chess/help.ts
//
// ヘルプの図解とチュートリアル（ui.help）。文言は locales/*.json の tabs / glossary / tutorials / rejections。
// あなた（HELP_VIEWER_ID）は白（席 "1"、盤の下側）。盤の index は a8 = 0 … h1 = 63。
import { HELP_VIEWER_ID, type GameHelp, type HelpSceneContext } from "@engine/sdk/ui/GameUI";
import {
  PIECES,
  positionKey,
  type ChessAction,
  type ChessState,
} from "@engine/ext-chess/rules/ChessRuleset";

/** "e4" → index */
export const sq = (name: string): number =>
  (8 - Number(name[1])) * 8 + (name.charCodeAt(0) - "a".charCodeAt(0));

const { P, R, Q, K } = PIECES;

/** 駒を並べた白番の局面（pieces は { e1: K, e8: -K } のように。正が白、負が黒） */
function position(
  ctx: HelpSceneContext<ChessState>,
  pieces: Record<string, number>,
  extra: Partial<Pick<ChessState, "castling" | "enPassant">> = {},
): ChessState {
  const state = ctx.start();
  state.board = new Array(64).fill(0);
  for (const [name, piece] of Object.entries(pieces)) state.board[sq(name)] = piece;
  state.turn = 1;
  state.castling = extra.castling ?? { wK: false, wQ: false, bK: false, bQ: false };
  state.enPassant = extra.enPassant ?? null;
  state.halfMoves = 0;
  state.positionHistory = [positionKey(state)];
  state.activePlayers = [HELP_VIEWER_ID];
  return state;
}

const move = (from: string, to: string, promotion?: number): ChessAction => ({
  type: "MOVE",
  from: sq(from),
  to: sq(to),
  playerId: HELP_VIEWER_ID,
  ...(promotion !== undefined ? { promotion } : {}),
});
const isMove = (from: string, to: string) => (a: ChessAction) =>
  a.type === "MOVE" && a.from === sq(from) && a.to === sq(to);

export const chessHelp: GameHelp<ChessState, ChessAction> = {
  icons: { special: "mdi-star-outline" },
  diagrams: {
    // キングサイドのキャスリング（e1 → g1、h1 のルークが f1 へ）
    castling: {
      setup: (ctx) =>
        position(
          ctx,
          { e1: K, h1: R, a1: R, f2: P, g2: P, h2: P, e8: -K },
          {
            castling: { wK: true, wQ: true, bK: false, bQ: false },
          },
        ),
      hint: move("e1", "g1"),
    },
    // d7-d5 と 2 マス進んだ黒のポーンを、e5 のポーンが d6 へ進んで取る
    en_passant: {
      setup: (ctx) => position(ctx, { e1: K, e5: P, d5: -P, e8: -K }, { enPassant: sq("d6") }),
      hint: move("e5", "d6"),
    },
    // 7 段目のポーンが 8 段目へ進んでクイーンになる
    promotion: {
      setup: (ctx) => position(ctx, { e1: K, b7: P, g8: -K }),
      hint: move("b7", "b8", Q),
    },
    // バックランクメイト: a1 のルークが a8 へ
    mate: {
      setup: (ctx) => position(ctx, { g1: K, a1: R, g8: -K, f7: -P, g7: -P, h7: -P }),
      hint: move("a1", "a8"),
    },
  },
  tutorials: {
    mate: {
      setup: (ctx) => position(ctx, { g1: K, a1: R, g8: -K, f7: -P, g7: -P, h7: -P }),
      steps: [{ id: "intro" }, { id: "move", expect: isMove("a1", "a8"), hint: move("a1", "a8") }],
    },
  },
};
