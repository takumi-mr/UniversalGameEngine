// packages/shared/ai/createSearchPlayer.ts
//
// ゲームの定義と局面の性質から、探索系 AI（mcts / minimax）の実体を選ぶ。
// - AI から見えない情報が無い: 完全な状態をそのまま読む（MCTS / Minimax）
// - 見えない情報があり、ゲームが決定化を持つ: 見えない部分を決定化で埋めて読む
//   （mcts → ISMCTS、minimax → 決定化ごとに Minimax を回して多数決する PIMC）
// - 見えない情報があり、決定化が無い: 覗かずに読む手段が無いので、合法手からランダムに指す
import type { AnyGameDefinition, BaseGameAction, BaseGameState } from "@engine/sdk";
import type { IAIPlayer } from "@engine/shared/ai/IAIPlayer";
import { MCTSPlayer } from "@engine/shared/ai/AIPlayer/MCTSPlayer";
import { MinimaxPlayer } from "@engine/shared/ai/AIPlayer/MinimaxPlayer";
import { InformationSetMCTSPlayer } from "@engine/shared/ai/AIPlayer/ISMCTSPlayer";
import { DeterminizedPlayer } from "@engine/shared/ai/AIPlayer/DeterminizedPlayer";
import { RandomPlayer } from "@engine/shared/ai/AIPlayer/RandomPlayer";

export type SearchAIType = "mcts" | "minimax";

export interface SearchPlayerOptions {
  maxDepth?: number;
  iterations?: number;
  timeLimitMs?: number;
  explorationConstant?: number;
  thinkDelayMs?: number;
  /** 探索用の乱数のシード（MCTS / ISMCTS。思考時間でなく反復回数で打ち切れば結果を再現できる）。既定はランダム */
  seed?: number;
}

export interface SearchPlayerChoice {
  player: IAIPlayer<BaseGameState, BaseGameAction>;
  /** 選んだ実体（ログ・診断用） */
  kind: "mcts" | "minimax" | "ismcts" | "pimc-minimax" | "random-no-determinizer";
}

export function createSearchPlayer(
  def: AnyGameDefinition,
  aiType: SearchAIType,
  playerId: string,
  hiddenInformation: boolean,
  options: SearchPlayerOptions = {},
): SearchPlayerChoice {
  const { ruleset, determinizer } = def;
  const minimax = () =>
    new MinimaxPlayer(playerId, ruleset, {
      maxDepth: options.maxDepth ?? 3,
      timeLimitMs: options.timeLimitMs,
      thinkDelayMs: options.thinkDelayMs ?? 0,
    });

  if (!hiddenInformation) {
    return aiType === "minimax"
      ? { player: minimax(), kind: "minimax" }
      : {
          player: new MCTSPlayer(playerId, ruleset, {
            iterations: options.iterations ?? 1000,
            timeLimitMs: options.timeLimitMs,
            explorationConstant: options.explorationConstant,
            thinkDelayMs: options.thinkDelayMs ?? 0,
            seed: options.seed,
          }),
          kind: "mcts",
        };
  }

  if (!determinizer) {
    return {
      player: new RandomPlayer(playerId, "RandomFallback", options.thinkDelayMs ?? 0),
      kind: "random-no-determinizer",
    };
  }

  return aiType === "minimax"
    ? {
        player: new DeterminizedPlayer(minimax(), determinizer, {
          timeLimitMs: options.timeLimitMs,
        }),
        kind: "pimc-minimax",
      }
    : {
        player: new InformationSetMCTSPlayer(playerId, ruleset, determinizer, {
          iterations: options.iterations ?? 1000,
          timeLimitMs: options.timeLimitMs,
          explorationConstant: options.explorationConstant,
          thinkDelayMs: options.thinkDelayMs ?? 0,
          seed: options.seed,
        }),
        kind: "ismcts",
      };
}
