// extensions/tsume-shogi/puzzles/stages.ts
//
// 組み込みの問題。generateStages.ts が作った（手で直してよい。ちょうどその手数で詰み、余詰が無いことは stages.test.ts が確かめる）。
import type { TsumeStageDef } from "@engine/ext-tsume-shogi/rules/catalog";

export const GENERATED_STAGES: TsumeStageDef[] = [
  {
    id: "mate1-1",
    tier: "mate1",
    // 手ごわさ 4
    sfen: "8k/8g/9/7+R1/9/9/9/9/9 G",
    solution: ["G*2a"],
  },
  {
    id: "mate1-2",
    tier: "mate1",
    // 手ごわさ 5
    sfen: "6k2/4rp1n1/9/9/3B5/9/9/9/9 G",
    solution: ["G*3b"],
  },
  {
    id: "mate1-3",
    tier: "mate1",
    // 手ごわさ 5
    sfen: "8k/9/7pB/9/7L1/9/9/9/9 G",
    solution: ["G*2b"],
  },
  {
    id: "mate1-4",
    tier: "mate1",
    // 手ごわさ 6
    sfen: "6k2/3S5/4b1G2/9/9/9/9/9/9 S",
    solution: ["S*3b"],
  },
  {
    id: "mate1-5",
    tier: "mate1",
    // 手ごわさ 7
    sfen: "4g1k2/9/5pP2/9/9/9/9/9/9 G",
    solution: ["G*3b"],
  },
  {
    id: "mate1-6",
    tier: "mate1",
    // 手ごわさ 7
    sfen: "6lk1/5R3/7r1/7p1/9/9/9/9/9 S",
    solution: ["S*1b"],
  },
  {
    id: "mate1-7",
    tier: "mate1",
    // 手ごわさ 8
    sfen: "5k3/6n2/6S2/9/3G5/9/9/9/9 G",
    solution: ["G*4b"],
  },
  {
    id: "mate1-8",
    tier: "mate1",
    // 手ごわさ 8
    sfen: "7kr/9/6SB1/5b3/9/9/9/9/9 -",
    solution: ["3c3b+"],
  },
  {
    id: "mate1-9",
    tier: "mate1",
    // 手ごわさ 9
    sfen: "6bk1/6b2/5r1S1/9/9/9/9/9/9 G",
    solution: ["G*1b"],
  },
  {
    id: "mate1-10",
    tier: "mate1",
    // 手ごわさ 9
    sfen: "8k/6B1n/9/9/9/9/9/9/9 R",
    solution: ["R*2a"],
  },
  {
    id: "mate1-11",
    tier: "mate1",
    // 手ごわさ 11
    sfen: "6k2/4+B1lg1/7g1/9/4+R4/9/9/9/9 R",
    solution: ["R*4a"],
  },
  {
    id: "mate1-12",
    tier: "mate1",
    // 手ごわさ 23
    sfen: "6+R2/8k/6pb1/6S2/9/9/9/9/9 R",
    solution: ["R*1a"],
  },
  {
    id: "mate3-1",
    tier: "mate3",
    // 手ごわさ 5
    sfen: "8k/9/7l1/8N/9/9/9/9/9 SL",
    solution: ["S*2b", "1a1b", "L*1c"],
  },
  {
    id: "mate3-2",
    tier: "mate3",
    // 手ごわさ 7
    sfen: "3p1k3/4RB3/9/5b1g1/9/9/9/9/9 G",
    solution: ["4b5a+", "4a3a", "G*3b"],
  },
  {
    id: "mate3-3",
    tier: "mate3",
    // 手ごわさ 8
    sfen: "7k1/8p/6L2/5p3/8S/9/9/9/9 GS",
    solution: ["G*3b", "2a1a", "S*2b"],
  },
  {
    id: "mate3-4",
    tier: "mate3",
    // 手ごわさ 9
    sfen: "4pnk2/9/9/6n2/3B5/9/9/9/9 RS",
    solution: ["R*3b", "3a2a", "S*1b"],
  },
  {
    id: "mate3-5",
    tier: "mate3",
    // 手ごわさ 10
    sfen: "4rk3/9/6l2/3B1S3/9/9/9/9/9 RS",
    solution: ["R*4b", "4a3a", "S*2b"],
  },
  {
    id: "mate3-6",
    tier: "mate3",
    // 手ごわさ 10
    sfen: "8k/6G2/9/7l1/9/9/9/9/9 B",
    solution: ["B*3c", "1a1b", "3c2b+"],
  },
  {
    id: "mate3-7",
    tier: "mate3",
    // 手ごわさ 11
    sfen: "7sk/6b2/6p1G/5B3/9/9/9/9/9 RS",
    solution: ["R*1b", "2a1b", "S*2b"],
  },
  {
    id: "mate3-8",
    tier: "mate3",
    // 手ごわさ 13
    sfen: "7k1/5g3/9/6S2/4B4/9/9/9/9 BS",
    solution: ["S*2b", "2a3b", "B*2c"],
  },
  {
    id: "mate3-9",
    tier: "mate3",
    // 手ごわさ 14
    sfen: "9/5+B2k/9/8+P/6r2/9/9/9/9 BG",
    solution: ["B*2c", "1b1a", "G*1b"],
  },
  {
    id: "mate3-10",
    tier: "mate3",
    // 手ごわさ 17
    sfen: "5k3/9/9/4N2g1/9/9/9/9/9 2R",
    solution: ["R*4b", "4a5a", "R*4a"],
  },
  {
    id: "mate3-11",
    tier: "mate3",
    // 手ごわさ 21
    sfen: "5k3/3b5/6B2/9/9/9/9/9/9 RS",
    solution: ["R*4b", "4a5a", "S*5b"],
  },
  {
    id: "mate3-12",
    tier: "mate3",
    // 手ごわさ 25
    sfen: "7kg/9/4L1G2/8l/9/9/9/9/9 RG",
    solution: ["R*3a", "2a3a", "G*3b"],
  },
  {
    id: "mate5-1",
    tier: "mate5",
    // 手ごわさ 8
    sfen: "6g1k/9/6+P1l/9/9/9/9/9/9 2SN",
    solution: ["S*1b", "1a1b", "N*2d", "1b1a", "S*1b"],
  },
  {
    id: "mate5-2",
    tier: "mate5",
    // 手ごわさ 9
    sfen: "6skp/9/7Bb/9/5L3/9/9/9/9 RGN",
    solution: ["N*3c", "2a2b", "R*2a", "2b3c", "G*3d"],
  },
  {
    id: "mate5-3",
    tier: "mate5",
    // 手ごわさ 11
    sfen: "4gpk2/9/9/5B3/9/9/9/9/9 GS",
    solution: ["S*2b", "3a4b", "G*5c", "4b3b", "4d3c+"],
  },
  {
    id: "mate5-4",
    tier: "mate5",
    // 手ごわさ 13
    sfen: "4S2k1/4+R4/6pn1/6l2/9/9/9/9/9 B2N",
    solution: ["N*1c", "2a1a", "B*2b", "1a1b", "N*2d"],
  },
  {
    id: "mate5-5",
    tier: "mate5",
    // 手ごわさ 14
    sfen: "9/3+P2k1G/9/5bG2/4p2n1/9/9/9/9 B",
    solution: ["B*4c", "3b3a", "1b2a", "3a4a", "6b5b"],
  },
  {
    id: "mate5-6",
    tier: "mate5",
    // 手ごわさ 17
    sfen: "6r2/5p1k1/9/9/5+B3/9/9/9/9 GL",
    solution: ["G*2c", "2b2a", "L*2b", "2a1a", "2c1b"],
  },
  {
    id: "mate5-7",
    tier: "mate5",
    // 手ごわさ 19
    sfen: "7b1/7k1/9/4+BR3/9/9/9/9/9 GNL",
    solution: ["N*1d", "2b2c", "G*2d", "2c1b", "L*1c"],
  },
  {
    id: "mate5-8",
    tier: "mate5",
    // 手ごわさ 22
    sfen: "6nk1/4P2g1/9/5N3/5+B3/9/9/9/9 B2G",
    solution: ["B*3b", "2a1a", "G*1b", "2b1b", "G*2a"],
  },
  {
    id: "mate5-9",
    tier: "mate5",
    // 手ごわさ 24
    sfen: "5k3/9/4p3R/3s5/3N5/9/9/9/9 RS",
    solution: ["1c4c+", "4a5a", "R*5b", "5a6a", "S*7b"],
  },
  {
    id: "mate5-10",
    tier: "mate5",
    // 手ごわさ 37
    sfen: "9/7k1/5S3/9/8g/9/9/9/9 RBG",
    solution: ["B*3a", "2b2c", "R*2b", "2c3c", "G*3d"],
  },
  {
    id: "mate7-1",
    tier: "mate7",
    // 手ごわさ 10
    sfen: "8k/6r2/7pp/5P1Nn/9/9/9/9/9 BGN",
    solution: ["B*3c", "1a2a", "G*1a", "2a3a", "N*4c", "3a4a", "3c5a+"],
  },
  {
    id: "mate7-2",
    tier: "mate7",
    // 手ごわさ 12
    sfen: "6bgk/6S2/6p1l/9/5S3/9/9/9/9 GL",
    solution: ["L*1b", "1a1b", "G*2c", "1b1a", "3b2a+", "1a2a", "G*1b"],
  },
  {
    id: "mate7-3",
    tier: "mate7",
    // 手ごわさ 13
    sfen: "7k1/9/6+B2/6p2/9/9/9/9/9 NL",
    solution: ["L*2c", "2a3a", "N*4c", "3a4a", "4c5a+", "4a3a", "2c2b+"],
  },
  {
    id: "mate7-4",
    tier: "mate7",
    // 手ごわさ 16
    sfen: "4gr3/5k3/3gN4/6p2/5PN2/9/9/9/9 RG",
    solution: ["G*4c", "4b3a", "R*3c", "3a2a", "3c3b+", "2a1a", "3e2c"],
  },
  {
    id: "mate7-5",
    tier: "mate7",
    // 手ごわさ 18
    sfen: "5kl2/9/9/9/7+B1/9/9/9/9 2GL",
    solution: ["G*4b", "4a4b", "G*4c", "4b4a", "L*4b", "4a5a", "4c5b"],
  },
  {
    id: "mate7-6",
    tier: "mate7",
    // 手ごわさ 20
    sfen: "8k/6G1s/7gp/7S1/9/9/9/9/9 BG",
    solution: ["B*2b", "2c2b", "3b2b", "1a2b", "G*3c", "2b2a", "G*2b"],
  },
  {
    id: "mate7-7",
    tier: "mate7",
    // 手ごわさ 22
    sfen: "9/5+Bgk1/9/9/5N3/9/9/9/9 RS",
    solution: ["4b3b", "2b3b", "G*3c", "3b4a", "R*4b", "4a5a", "S*6b"],
  },
  {
    id: "mate7-8",
    tier: "mate7",
    // 手ごわさ 38
    sfen: "4g4/5k3/2B6/4S4/9/9/9/9/9 RG",
    solution: ["7c5a+", "4b5a", "R*5b", "5a5b", "G*5c", "5b5a", "G*5b"],
  },
];
