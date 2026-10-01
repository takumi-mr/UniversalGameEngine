// extensions/mancala/rules/MancalaRuleset.ts
import { z } from "zod";
import type { BaseGameState, BaseGameAction, GameRuleset, IGameRNG } from "@engine/sdk";

export interface MancalaState extends BaseGameState {
  board: number[]; // 長さ14の配列（0~5: P1陣地, 6: P1ストア, 7~12: P2陣地, 13: P2ストア）
  turn: 1 | -1; // 1: P1(下側), -1: P2(上側)
  scores: Record<number, number>;
  resignedBy?: 1 | -1; // 投了した側
}

export interface MancalaAction extends BaseGameAction {
  type: "SOW" | "RESIGN";
  pitIndex?: number; // SOW: 0~5 または 7~12
}

export const P1_STORE = 6;
export const P2_STORE = 13;
export const TOTAL_STONES = 48;

/** side の陣地のポケット（ストアを除く） */
export function pitsOf(side: 1 | -1): number[] {
  return side === 1 ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12];
}

/** action.playerId がどちらの側か（着席していなければ null。誰も着席していなければ手番側） */
function sideOf(state: MancalaState, playerId?: string): 1 | -1 | null {
  const players = state.players ?? {};
  if (playerId !== undefined && players[1] === playerId) return 1;
  if (playerId !== undefined && players[-1] === playerId) return -1;
  if (players[1] == null && players[-1] == null) return state.turn;
  return null;
}

export const MancalaRuleset: GameRuleset<MancalaState, MancalaAction> = {
  getInitialState: (_options?: unknown, _rng?: IGameRNG): MancalaState => {
    // 各ポケットに石を4個ずつ。ストア(6, 13)は0個。
    const board = [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0];

    return {
      status: "WAITING",
      board,
      turn: 1,
      scores: { 1: 0, "-1": 0 },
      players: { 1: null, "-1": null },
      activePlayers: [],
      message: "Game Started!",
    };
  },

  // pitIndex は 0〜13 の盤上位置（各自の店 6 / 13 は isValidAction が弾く）
  usesRng: false,
  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("SOW"), pitIndex: z.number().int().min(0).max(13) }),
    z.object({ type: z.literal("RESIGN") }),
  ]),

  isValidAction: (state, action) => {
    if (state.status !== "PLAYING") return false;
    if (action.type === "RESIGN") return sideOf(state, action.playerId) !== null;
    if (action.type !== "SOW") return false;

    // 手番プレイヤーの検証
    if (sideOf(state, action.playerId) !== state.turn) return false;

    const { pitIndex } = action;
    if (pitIndex === undefined || !Number.isInteger(pitIndex)) return false;

    // 自分の陣地のポケットで、石があること
    if (!pitsOf(state.turn).includes(pitIndex)) return false;
    return state.board[pitIndex] > 0;
  },

  reduce: (state, action, _rng?: IGameRNG) => {
    const newState = structuredClone(state);

    if (action.type === "RESIGN") {
      const side = sideOf(state, action.playerId) ?? state.turn;
      newState.resignedBy = side;
      newState.status = "FINISHED";
      newState.message = `Player ${side === 1 ? 1 : 2} resigned`;
      newState.activePlayers = [];
      return newState;
    }
    if (action.pitIndex === undefined) return newState;

    const pitIndex = action.pitIndex;
    const isP1 = newState.turn === 1;

    const ownStore = isP1 ? 6 : 13;
    const oppStore = isP1 ? 13 : 6;

    // 1. 石を手に取る
    let stones = newState.board[pitIndex];
    newState.board[pitIndex] = 0;

    // 2. 種まき（Sowing）
    let currentIndex = pitIndex;
    while (stones > 0) {
      currentIndex = (currentIndex + 1) % 14;

      // 相手のストアには石を落とさない（スキップ）
      if (currentIndex === oppStore) continue;

      newState.board[currentIndex]++;
      stones--;
    }

    // 3. ルール判定：横取り（Capture）
    // 最後の石が「自分の陣地の空のポケット」に落ちた場合、向かい側の石ごと奪う
    const isOwnPit = isP1
      ? currentIndex >= 0 && currentIndex <= 5
      : currentIndex >= 7 && currentIndex <= 12;
    if (isOwnPit && newState.board[currentIndex] === 1) {
      const oppositeIndex = 12 - currentIndex; // 向かいのポケットの計算式
      if (newState.board[oppositeIndex] > 0) {
        // 横取り発生！
        const captured = newState.board[currentIndex] + newState.board[oppositeIndex];
        newState.board[ownStore] += captured;
        newState.board[currentIndex] = 0;
        newState.board[oppositeIndex] = 0;
        newState.message = "Capture! (横取り)";
      } else {
        newState.message = "";
      }
    } else {
      newState.message = "";
    }

    // 4. ルール判定：連続ターン（Extra Turn）
    // 最後の石が自分のストアで終わったら、もう一度自分の番
    let extraTurn = false;
    if (currentIndex === ownStore) {
      extraTurn = true;
      newState.message = "Extra Turn! (もう一回)";
    }

    // 5. 終了判定（どちらかの陣地の石がすべて無くなったか）
    const p1Empty = newState.board.slice(0, 6).every((s) => s === 0);
    const p2Empty = newState.board.slice(7, 13).every((s) => s === 0);

    if (p1Empty || p2Empty) {
      // 残った石をすべて自分のストアに回収
      for (let i = 0; i <= 5; i++) {
        newState.board[6] += newState.board[i];
        newState.board[i] = 0;
      }
      for (let i = 7; i <= 12; i++) {
        newState.board[13] += newState.board[i];
        newState.board[i] = 0;
      }
      newState.status = "FINISHED";
    } else if (!extraTurn) {
      // 連続ターンでなければ手番交代
      newState.turn = (newState.turn * -1) as 1 | -1;
    }

    // スコアとアクティブプレイヤーの更新
    newState.scores = { 1: newState.board[6], "-1": newState.board[13] };
    const nextPlayer = newState.players?.[newState.turn];
    newState.activePlayers = nextPlayer && newState.status === "PLAYING" ? [nextPlayer] : [];

    return newState;
  },

  checkWinCondition: (state) => {
    if (state.resignedBy) {
      const winner = -state.resignedBy as 1 | -1;
      const winnerId = state.players?.[winner];
      return {
        isFinished: true,
        winnerIds: winnerId ? [winnerId] : [],
        message: `Game Over. Player ${winner === 1 ? 1 : 2} Wins by resignation!`,
      };
    }
    if (state.status === "FINISHED") {
      const p1Score = state.board[6];
      const p2Score = state.board[13];
      let msg = "Draw!";
      let winnerIds: string[] = [];
      if (p1Score > p2Score) {
        msg = "Player 1 Wins!";
        const p1Id = state.players?.[1];
        if (p1Id) winnerIds = [p1Id];
      } else if (p2Score > p1Score) {
        msg = "Player 2 Wins!";
        const p2Id = state.players?.[-1];
        if (p2Id) winnerIds = [p2Id];
      }
      return { isFinished: true, winnerIds, message: `Game Over. ${msg}` };
    }
    return { isFinished: false };
  },

  // 拒否の理由: 相手のポケット・空のポケット（手番・着席はホストの共通の理由）
  explainInvalidAction: (state, action) => {
    if (state.status !== "PLAYING" || action.type !== "SOW") return undefined;
    if (sideOf(state, action.playerId) !== state.turn) return undefined;
    const { pitIndex } = action;
    if (pitIndex === undefined) return undefined;
    if (!pitsOf(state.turn).includes(pitIndex)) return { code: "NOT_YOUR_PIT" };
    return state.board[pitIndex] > 0 ? undefined : { code: "EMPTY_PIT" };
  },

  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING") return [];
    if (sideOf(state, playerId) !== state.turn) return [];

    return pitsOf(state.turn)
      .filter((i) => state.board[i] > 0)
      .map((pitIndex) => ({ type: "SOW", pitIndex, playerId }) as MancalaAction);
  },
};
