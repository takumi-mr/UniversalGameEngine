import { z } from "zod";
import type { BaseGameState, GameRuleset } from "@engine/shared/GameRules";
import type { IGameRNG } from "@engine/shared/utils/IGameRNG";
import {
  LogicCircuitEngine,
  type LogicBlockType,
  type LogicBlock,
  type Connection,
} from "@engine/shared/utils/LogicCircuitEngine";

export interface LogicCircuitState extends BaseGameState {
  blocks: Record<string, LogicBlock>;
  connections: Connection[];
}

export type LogicCircuitAction =
  | { type: "ADD_BLOCK"; gateType: LogicBlockType; x?: number; y?: number }
  | { type: "REMOVE_BLOCK"; blockId: string }
  | { type: "MOVE_BLOCK"; blockId: string; x: number; y: number }
  | {
      type: "CONNECT";
      fromBlockId: string;
      fromPinIndex: number;
      toBlockId: string;
      toPinIndex: number;
    }
  | {
      type: "DISCONNECT";
      fromBlockId: string;
      fromPinIndex: number;
      toBlockId: string;
      toPinIndex: number;
    }
  | { type: "TOGGLE_SWITCH"; blockId: string }
  | { type: "RESET" };

/** 決定論的なブロック ID: prefix_1, prefix_2, ... のうち未使用の最小番号を返す */
function nextBlockId(blocks: Record<string, unknown>, prefix: string): string {
  let n = 1;
  while (blocks[`${prefix}_${n}`] !== undefined) n++;
  return `${prefix}_${n}`;
}

// アクションの部品: ブロック ID は短い文字列、座標は有限の数、ピン番号は小さな非負整数
const blockId = z.string().min(1).max(64);
const coord = z.number().min(-100_000).max(100_000);
const pin = z.number().int().min(0).max(255);

export const LogicCircuitRuleset: GameRuleset<LogicCircuitState, LogicCircuitAction> = {
  getInitialState: (_options?: unknown, _rng?: IGameRNG): LogicCircuitState => {
    return {
      status: "PLAYING",
      blocks: {},
      connections: [],
      activePlayers: [],
    };
  },

  // isValidAction は何でも通すので、形の検査はこのスキーマだけが行う（gateType はカスタムブロック名も取り得る）
  usesRng: false,
  actionSchema: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("ADD_BLOCK"),
      gateType: z.string().min(1).max(64),
      x: coord.optional(),
      y: coord.optional(),
    }),
    z.object({ type: z.literal("REMOVE_BLOCK"), blockId }),
    z.object({ type: z.literal("MOVE_BLOCK"), blockId, x: coord, y: coord }),
    z.object({
      type: z.literal("CONNECT"),
      fromBlockId: blockId,
      fromPinIndex: pin,
      toBlockId: blockId,
      toPinIndex: pin,
    }),
    z.object({
      type: z.literal("DISCONNECT"),
      fromBlockId: blockId,
      fromPinIndex: pin,
      toBlockId: blockId,
      toPinIndex: pin,
    }),
    z.object({ type: z.literal("TOGGLE_SWITCH"), blockId }),
    z.object({ type: z.literal("RESET") }),
  ]),

  isValidAction: (state, _action) => {
    if (state.status !== "PLAYING") return false;
    return true;
  },

  reduce: (state, action, _rng?: IGameRNG) => {
    const newState = structuredClone(state);

    switch (action.type) {
      case "ADD_BLOCK": {
        const id = nextBlockId(newState.blocks, "block");
        newState.blocks[id] = {
          id,
          type: action.gateType,
          outputs: [0],
          x: action.x || 100,
          y: action.y || 100,
        };
        break;
      }
      case "MOVE_BLOCK": {
        if (newState.blocks[action.blockId]) {
          newState.blocks[action.blockId].x = action.x;
          newState.blocks[action.blockId].y = action.y;
        }
        break;
      }
      case "REMOVE_BLOCK": {
        delete newState.blocks[action.blockId];
        newState.connections = newState.connections.filter(
          (c) => c.fromBlockId !== action.blockId && c.toBlockId !== action.blockId,
        );
        break;
      }
      case "CONNECT": {
        // Remove existing connection to same input pin
        newState.connections = newState.connections.filter(
          (c) => !(c.toBlockId === action.toBlockId && c.toPinIndex === action.toPinIndex),
        );
        newState.connections.push({
          fromBlockId: action.fromBlockId,
          fromPinIndex: action.fromPinIndex,
          toBlockId: action.toBlockId,
          toPinIndex: action.toPinIndex,
        });
        break;
      }
      case "DISCONNECT": {
        newState.connections = newState.connections.filter(
          (c) =>
            !(
              c.fromBlockId === action.fromBlockId &&
              c.fromPinIndex === action.fromPinIndex &&
              c.toBlockId === action.toBlockId &&
              c.toPinIndex === action.toPinIndex
            ),
        );
        break;
      }
      case "TOGGLE_SWITCH": {
        const block = newState.blocks[action.blockId];
        if (block?.type === "SWITCH") {
          block.outputs = [block.outputs?.[0] === 1 ? 0 : 1];
        }
        break;
      }
      case "RESET":
        return LogicCircuitRuleset.getInitialState();
    }

    // Run simulation
    LogicCircuitEngine.simulate(newState.blocks, newState.connections);

    return newState;
  },

  checkWinCondition: (_state) => ({ isFinished: false }),
  getLegalActions: (_state, _playerId) => [],
};
