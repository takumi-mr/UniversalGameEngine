// extensions/novel/rules/NovelRuleset.ts
import { z } from "zod";
import type { GameRuleset, IGameRNG } from "@engine/sdk";
import type {
  NovelState,
  NovelAction,
  EnhancedScenarioNode,
  WaveformMinigameState,
  CircuitMinigameState,
  SupportedLocale,
} from "./types";
import { resolveLocaleText } from "./types";
import { cradleScenario } from "./scenarioData";
import { evaluateExpression } from "@engine/ext-novel/rules/condition";

export interface NovelOptions {
  [key: string]: unknown;
  scenario?: Record<string, EnhancedScenarioNode>;
  startNodeId?: string;
  initialFlags?: Record<string, string | number | boolean | null>;
  initialSanity?: number;
  initialSyncRate?: number;
  initialLocale?: SupportedLocale;
  players?: Record<string, string | null>;
}

// 4x4サーキット用の初期配置 (ビットフラグ: 1=上, 2=右, 4=下, 8=左)
const DEFAULT_CIRCUIT_GRID = [6, 12, 10, 6, 5, 3, 9, 5, 10, 6, 12, 10, 3, 9, 3, 10];

function createDefaultWaveform(): WaveformMinigameState {
  return {
    type: "waveform",
    targetFreq: 4,
    targetAmp: 3,
    targetPhase: 2,
    currentFreq: 1,
    currentAmp: 1,
    currentPhase: 0,
    syncScore: 20,
    attemptsLeft: 5,
    cleared: false,
  };
}

function createDefaultCircuit(): CircuitMinigameState {
  return {
    type: "circuit",
    size: 4,
    grid: [...DEFAULT_CIRCUIT_GRID],
    startIdx: 0,
    goalIdx: 15,
    corruptedIndices: [5, 10],
    movesLeft: 12,
    cleared: false,
  };
}

// サーキットのセルを90度時計回りに回転
function rotateCircuitCell(val: number): number {
  let rotated = 0;
  if (val & 1) rotated |= 2;
  if (val & 2) rotated |= 4;
  if (val & 4) rotated |= 8;
  if (val & 8) rotated |= 1;
  return rotated;
}

// 0(左上)から15(右下)まで道が繋がっているかBFSで判定
export function checkCircuitConnected(grid: number[], size: number = 4): boolean {
  const visited = new Set<number>();
  const queue = [0];
  visited.add(0);

  const startVal = grid[0];
  if (!(startVal & 2 || startVal & 4)) return false;

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === 15) return true;

    const r = Math.floor(curr / size);
    const c = curr % size;
    const val = grid[curr];

    // 上 (r - 1)
    if (r > 0 && val & 1) {
      const nextIdx = (r - 1) * size + c;
      const nextVal = grid[nextIdx];
      if (nextVal & 4 && !visited.has(nextIdx)) {
        visited.add(nextIdx);
        queue.push(nextIdx);
      }
    }
    // 右 (c + 1)
    if (c < size - 1 && val & 2) {
      const nextIdx = r * size + (c + 1);
      const nextVal = grid[nextIdx];
      if (nextVal & 8 && !visited.has(nextIdx)) {
        visited.add(nextIdx);
        queue.push(nextIdx);
      }
    }
    // 下 (r + 1)
    if (r < size - 1 && val & 4) {
      const nextIdx = (r + 1) * size + c;
      const nextVal = grid[nextIdx];
      if (nextVal & 1 && !visited.has(nextIdx)) {
        visited.add(nextIdx);
        queue.push(nextIdx);
      }
    }
    // 左 (c - 1)
    if (c > 0 && val & 8) {
      const nextIdx = r * size + (c - 1);
      const nextVal = grid[nextIdx];
      if (nextVal & 2 && !visited.has(nextIdx)) {
        visited.add(nextIdx);
        queue.push(nextIdx);
      }
    }
  }

  return false;
}

function calculateWaveformSync(state: WaveformMinigameState): number {
  const fDiff = Math.abs(state.targetFreq - state.currentFreq);
  const aDiff = Math.abs(state.targetAmp - state.currentAmp);
  const pDiff = Math.abs(state.targetPhase - state.currentPhase);
  const penalty = fDiff * 16 + aDiff * 14 + pDiff * 10;
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

function evaluateCondition(condition: string, state: NovelState): boolean {
  try {
    const scope = {
      ...state.flags,
      sanity: state.sanity,
      syncRate: state.syncRate,
    };
    return !!evaluateExpression(condition, scope);
  } catch (_e) {
    return false;
  }
}

export const NovelRuleset: GameRuleset<NovelState, NovelAction, NovelOptions> = {
  getInitialState: (options?: NovelOptions, _rng?: IGameRNG): NovelState => {
    const scenario = options?.scenario || cradleScenario;
    const startNodeId = options?.startNodeId || "start";
    const locale: SupportedLocale = options?.initialLocale || "ja";
    const initialFlags = options?.initialFlags || {
      strength: 5,
      c1_attitude: "rational",
      picked_phone: true,
      minato_trust: 0,
    };
    const startNode = scenario[startNodeId];
    const isEnd = startNode?.type === "end";

    return {
      status: isEnd ? "FINISHED" : "PLAYING",
      currentNodeId: startNodeId,
      flags: { ...initialFlags },
      scenario,
      log:
        startNode && startNode.text
          ? [{ id: startNodeId, speaker: startNode.speaker, text: startNode.text }]
          : [],
      sanity: options?.initialSanity ?? 80,
      syncRate: options?.initialSyncRate ?? 20,
      chapter: startNode?.chapter || "Chapter 1",
      activeMinigame:
        startNode?.type === "minigame"
          ? startNode.minigameType === "waveform"
            ? createDefaultWaveform()
            : startNode.minigameType === "circuit"
              ? createDefaultCircuit()
              : null
          : null,
      endingId: isEnd ? startNode?.endingId || null : null,
      locale,
      // 席は空けておき、ホストの組み込み JOIN で実際のユーザーを座らせる
      // （架空の ID で埋めると誰も着席できず、サーバーが全ての操作を捨てる）
      players: options?.players ? { ...options.players } : { "1": null },
      activePlayers: Object.values(options?.players ?? {}).filter(
        (p): p is string => typeof p === "string",
      ),
      message: isEnd ? resolveLocaleText(startNode?.message, locale) : "Game Started",
    };
  },

  usesRng: false,

  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("NEXT") }),
    z.object({ type: z.literal("SELECT"), choiceIndex: z.number().int().min(0).max(99) }),
    z.object({
      type: z.literal("WAVEFORM_TUNE"),
      param: z.enum(["freq", "amp", "phase"]),
      delta: z.number().int().min(-2).max(2),
    }),
    z.object({ type: z.literal("WAVEFORM_SUBMIT") }),
    z.object({ type: z.literal("CIRCUIT_ROTATE"), index: z.number().int().min(0).max(15) }),
    z.object({ type: z.literal("CIRCUIT_SUBMIT") }),
    z.object({ type: z.literal("SET_LOCALE"), locale: z.enum(["ja", "en"]) }),
    z.object({ type: z.literal("RESTART") }),
  ]),

  isValidAction: (state, action) => {
    if (action.type === "SET_LOCALE") {
      return ["ja", "en"].includes(action.locale);
    }

    if (state.status === "FINISHED") {
      return action.type === "RESTART";
    }
    if (state.status !== "PLAYING") return false;

    if (action.type === "RESTART") return true;

    const node = state.scenario[state.currentNodeId];
    if (!node) return false;

    // ミニゲーム中
    if (state.activeMinigame) {
      if (state.activeMinigame.type === "waveform") {
        if (action.type === "WAVEFORM_TUNE") {
          return ["freq", "amp", "phase"].includes(action.param);
        }
        if (action.type === "WAVEFORM_SUBMIT") return true;
        return false;
      }
      if (state.activeMinigame.type === "circuit") {
        if (action.type === "CIRCUIT_ROTATE") {
          return action.index >= 0 && action.index < 16;
        }
        if (action.type === "CIRCUIT_SUBMIT") return true;
        return false;
      }
    }

    if (node.type === "minigame") {
      if (action.type === "NEXT") return true;
    }

    if (action.type === "NEXT") {
      return node.type === "text" || node.type === "condition";
    }

    if (action.type === "SELECT") {
      return (
        node.type === "choice" &&
        node.choices !== undefined &&
        action.choiceIndex >= 0 &&
        action.choiceIndex < node.choices.length
      );
    }

    return false;
  },

  reduce: (state, action, _rng?: IGameRNG): NovelState => {
    const nextState = structuredClone(state);

    if (action.type === "SET_LOCALE") {
      nextState.locale = action.locale;
      const curr = nextState.scenario[nextState.currentNodeId];
      if (curr && curr.type === "end") {
        nextState.message = resolveLocaleText(curr.message, nextState.locale);
      }
      return nextState;
    }

    if (action.type === "RESTART") {
      return NovelRuleset.getInitialState({
        scenario: state.scenario,
        initialLocale: state.locale,
        players: state.players,
      });
    }

    const node = nextState.scenario[nextState.currentNodeId];
    if (!node) return nextState;

    // 1. ミニゲームの操作処理
    if (nextState.activeMinigame) {
      if (nextState.activeMinigame.type === "waveform") {
        if (action.type === "WAVEFORM_TUNE") {
          const game = nextState.activeMinigame;
          if (action.param === "freq") {
            game.currentFreq = Math.max(1, Math.min(8, game.currentFreq + action.delta));
          } else if (action.param === "amp") {
            game.currentAmp = Math.max(1, Math.min(6, game.currentAmp + action.delta));
          } else if (action.param === "phase") {
            game.currentPhase = (game.currentPhase + action.delta + 8) % 8;
          }
          game.syncScore = calculateWaveformSync(game);
          return nextState;
        }

        if (action.type === "WAVEFORM_SUBMIT") {
          const game = nextState.activeMinigame;
          const isSuccess = game.syncScore >= 80;
          nextState.activeMinigame = null;
          const targetNodeId = isSuccess
            ? node.onSuccessNode || node.next || "end"
            : node.onFailNode || node.next || "end";

          if (isSuccess) {
            nextState.syncRate = Math.min(100, nextState.syncRate + 15);
          } else {
            nextState.sanity = Math.max(0, nextState.sanity - 15);
          }
          return advanceToNode(nextState, targetNodeId);
        }
      }

      if (nextState.activeMinigame.type === "circuit") {
        if (action.type === "CIRCUIT_ROTATE") {
          const game = nextState.activeMinigame;
          game.grid[action.index] = rotateCircuitCell(game.grid[action.index]);
          game.movesLeft = Math.max(0, game.movesLeft - 1);
          return nextState;
        }

        if (action.type === "CIRCUIT_SUBMIT") {
          const game = nextState.activeMinigame;
          const isConnected = checkCircuitConnected(game.grid, game.size);
          nextState.activeMinigame = null;
          const targetNodeId = isConnected
            ? node.onSuccessNode || node.next || "end"
            : node.onFailNode || node.next || "end";

          if (isConnected) {
            nextState.sanity = Math.min(100, nextState.sanity + 10);
            nextState.syncRate = Math.min(100, nextState.syncRate + 10);
          } else {
            nextState.sanity = Math.max(0, nextState.sanity - 20);
          }
          return advanceToNode(nextState, targetNodeId);
        }
      }
    }

    // 2. ミニゲーム開始
    if (node.type === "minigame" && !nextState.activeMinigame) {
      if (node.minigameType === "waveform") {
        nextState.activeMinigame = createDefaultWaveform();
        return nextState;
      }
      if (node.minigameType === "circuit") {
        nextState.activeMinigame = createDefaultCircuit();
        return nextState;
      }
    }

    // 3. テキスト送り (NEXT)
    if (action.type === "NEXT" && node.type === "text") {
      const nextId = node.next || "end";
      return advanceToNode(nextState, nextId);
    }

    // 4. 選択肢 (SELECT)
    if (action.type === "SELECT" && node.type === "choice" && node.choices) {
      const choice = node.choices[action.choiceIndex];
      if (choice) {
        if (choice.sanityChange) {
          nextState.sanity = Math.max(0, Math.min(100, nextState.sanity + choice.sanityChange));
        }
        if (choice.syncChange) {
          nextState.syncRate = Math.max(0, Math.min(100, nextState.syncRate + choice.syncChange));
        }
        if (choice.actions) {
          for (const a of choice.actions) {
            if (a.type === "set") nextState.flags[a.flag] = a.value;
            if (a.type === "add") {
              const cur = Number(nextState.flags[a.flag]) || 0;
              nextState.flags[a.flag] = cur + a.value;
            }
          }
        }
        return advanceToNode(nextState, choice.next);
      }
    }

    return nextState;
  },

  checkWinCondition: (state) => {
    if (state.status === "FINISHED") {
      return {
        isFinished: true,
        winnerIds: Object.values(state.players || {}).filter(Boolean) as string[],
        message: state.message,
      };
    }
    return { isFinished: false };
  },

  getLegalActions: (state, playerId) => {
    if (state.status === "FINISHED") {
      return [{ type: "RESTART", playerId }];
    }
    if (state.status !== "PLAYING") return [];

    if (state.activeMinigame) {
      if (state.activeMinigame.type === "waveform") {
        return [
          { type: "WAVEFORM_TUNE", param: "freq", delta: 1, playerId },
          { type: "WAVEFORM_TUNE", param: "freq", delta: -1, playerId },
          { type: "WAVEFORM_TUNE", param: "amp", delta: 1, playerId },
          { type: "WAVEFORM_TUNE", param: "amp", delta: -1, playerId },
          { type: "WAVEFORM_TUNE", param: "phase", delta: 1, playerId },
          { type: "WAVEFORM_TUNE", param: "phase", delta: -1, playerId },
          { type: "WAVEFORM_SUBMIT", playerId },
        ];
      }
      if (state.activeMinigame.type === "circuit") {
        const actions: NovelAction[] = [];
        for (let i = 0; i < 16; i++) {
          actions.push({ type: "CIRCUIT_ROTATE", index: i, playerId });
        }
        actions.push({ type: "CIRCUIT_SUBMIT", playerId });
        return actions;
      }
    }

    const node = state.scenario[state.currentNodeId];
    if (!node) return [];

    if (node.type === "text" || node.type === "condition") {
      return [{ type: "NEXT", playerId }];
    }

    if (node.type === "minigame") {
      return [{ type: "NEXT", playerId }];
    }

    if (node.type === "choice" && node.choices) {
      return node.choices.map((_, index) => ({
        type: "SELECT",
        choiceIndex: index,
        playerId,
      }));
    }

    return [];
  },
};

// ノードを進め、条件ノードの場合は自動で評価して分岐するヘルパー
function advanceToNode(state: NovelState, targetNodeId: string): NovelState {
  let currId = targetNodeId;
  let currNode = state.scenario[currId];

  while (currNode && currNode.type === "condition") {
    const passed = evaluateCondition(currNode.if || "true", state);
    currId = passed ? currNode.then || "end" : currNode.else || "end";
    currNode = state.scenario[currId];
  }

  state.currentNodeId = currId;

  if (!currNode || currNode.type === "end") {
    state.status = "FINISHED";
    state.endingId = currNode?.endingId || null;
    state.message = resolveLocaleText(currNode?.message, state.locale) || "The End";
    return state;
  }

  if (currNode.chapter) {
    state.chapter = currNode.chapter;
  }

  if (currNode.text) {
    state.log.push({
      id: currId,
      speaker: currNode.speaker,
      text: currNode.text,
    });
  }

  if (currNode.type === "minigame") {
    if (currNode.minigameType === "waveform") {
      state.activeMinigame = createDefaultWaveform();
    } else if (currNode.minigameType === "circuit") {
      state.activeMinigame = createDefaultCircuit();
    }
  }

  return state;
}
