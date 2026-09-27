// packages/extension-host/installed.ts
//
// このホストにインストールされている拡張機能（ゲーム）の一覧。
// 今は静的な一覧で、ここに足したパッケージだけが登録される。将来はバックエンドが管理する一覧に置き換える。
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import caveDive from "@engine/ext-cave-dive";
import chess from "@engine/ext-chess";
import cyberStrike from "@engine/ext-cyber-strike";
import daifugo from "@engine/ext-daifugo";
import decathlon from "@engine/ext-decathlon";
import equilibrium from "@engine/ext-equilibrium";
import go from "@engine/ext-go";
import hakoiriMusume from "@engine/ext-hakoiri-musume";
import hanafuda from "@engine/ext-hanafuda";
import highLow from "@engine/ext-high-low";
import logicCircuit from "@engine/ext-logic-circuit";
import mahjong from "@engine/ext-mahjong";
import mancala from "@engine/ext-mancala";
import minesweeper from "@engine/ext-minesweeper";
import novel from "@engine/ext-novel";
import othello from "@engine/ext-othello";
import pokemonPocket from "@engine/ext-pokemon-pocket";
import rubiksCube from "@engine/ext-rubiks-cube";
import shogi from "@engine/ext-shogi";
import speed from "@engine/ext-speed";
import sudoku from "@engine/ext-sudoku";
import texasHoldem from "@engine/ext-texas-holdem";
import theGameOfLife from "@engine/ext-the-game-of-life";
import tictactoe from "@engine/ext-tictactoe";
import towerOfHanoi from "@engine/ext-tower-of-hanoi";
import uno from "@engine/ext-uno";
import werewolf from "@engine/ext-werewolf";
import wordle from "@engine/ext-wordle";

export const installedExtensions: readonly AnyGameExtension[] = [
  ...caveDive,
  ...chess,
  ...cyberStrike,
  ...daifugo,
  ...decathlon,
  ...equilibrium,
  ...go,
  ...hakoiriMusume,
  ...hanafuda,
  ...highLow,
  ...logicCircuit,
  ...mahjong,
  ...mancala,
  ...minesweeper,
  ...novel,
  ...othello,
  ...pokemonPocket,
  ...rubiksCube,
  ...shogi,
  ...speed,
  ...sudoku,
  ...texasHoldem,
  ...theGameOfLife,
  ...tictactoe,
  ...towerOfHanoi,
  ...uno,
  ...werewolf,
  ...wordle,
];
