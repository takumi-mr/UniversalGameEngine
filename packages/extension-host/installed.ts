// packages/extension-host/installed.ts
//
// このホストにインストールされている拡張機能（ゲーム）の一覧。
// 今は静的な一覧で、ここに足したパッケージだけが登録される。将来はバックエンドが管理する一覧に置き換える。
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import game2048 from "@engine/ext-2048";
import backgammon from "@engine/ext-backgammon";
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
import nonogram from "@engine/ext-nonogram";
import novel from "@engine/ext-novel";
import oldMaid from "@engine/ext-old-maid";
import oneStroke from "@engine/ext-one-stroke";
import reversi from "@engine/ext-reversi";
import shogi from "@engine/ext-shogi";
import speed from "@engine/ext-speed";
import sudoku from "@engine/ext-sudoku";
import texasHoldem from "@engine/ext-texas-holdem";
import tictactoe from "@engine/ext-tictactoe";
import towerOfHanoi from "@engine/ext-tower-of-hanoi";
import tsumeShogi from "@engine/ext-tsume-shogi";
import twinMirror from "@engine/ext-twin-mirror";
import werewolf from "@engine/ext-werewolf";

export const installedExtensions: readonly AnyGameExtension[] = [
  ...game2048,
  ...backgammon,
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
  ...nonogram,
  ...novel,
  ...oldMaid,
  ...oneStroke,
  ...reversi,
  ...shogi,
  ...speed,
  ...sudoku,
  ...texasHoldem,
  ...tictactoe,
  ...towerOfHanoi,
  ...tsumeShogi,
  ...twinMirror,
  ...werewolf,
];
