// extensions/one-stroke/puzzles/stages.ts
//
// 組み込みステージ。generateStages.ts が作った（手で直してよい。解けることは stages.test.ts が確かめる）。
import type { OneStrokeStageDef } from "@engine/ext-one-stroke/rules/catalog";

export const GENERATED_STAGES: OneStrokeStageDef[] = [
  {
    id: "easy-1",
    tier: "easy",
    // 手ごわさ 123
    // prettier-ignore
    rows: [
      "#....",
      "#.#..",
      "..#..",
      ".....",
      "..S..",
    ],
    solution: "ULDLUURUURRRDDDDLUUU",
  },
  {
    id: "easy-2",
    tier: "easy",
    // 手ごわさ 171
    // prettier-ignore
    rows: [
      ".....",
      ".....",
      "....#",
      "..#.#",
      "..#.S",
    ],
    solution: "LUUURULLLLDDDDRUUURD",
  },
  {
    id: "easy-3",
    tier: "easy",
    // 手ごわさ 202
    // prettier-ignore
    rows: [
      ".....",
      "..##.",
      "##S..",
      ".....",
      ".....",
    ],
    solution: "DLLDRRRRULURUULLLLDR",
  },
  {
    id: "easy-4",
    tier: "easy",
    // 手ごわさ 286
    // prettier-ignore
    rows: [
      "#....",
      "#..#.",
      "...#.",
      ".....",
      "....S",
    ],
    solution: "UUUULLLDRDDRDLLLURUL",
  },
  {
    id: "easy-5",
    tier: "easy",
    // 手ごわさ 410
    // prettier-ignore
    rows: [
      ".....",
      ".##..",
      "....#",
      "....#",
      "S....",
    ],
    solution: "UUUURRRRDLDDLULDDRRR",
  },
  {
    id: "easy-6",
    tier: "easy",
    // 手ごわさ 674
    // prettier-ignore
    rows: [
      "....#",
      "....#",
      ".....",
      ".S#..",
      "..#..",
    ],
    solution: "DLUUUURRRDLLDRRRDDLU",
  },
  {
    id: "easy-7",
    tier: "easy",
    // 手ごわさ 1048
    // prettier-ignore
    rows: [
      ".....",
      "..#..",
      "..#..",
      "...S#",
      "....#",
    ],
    solution: "DLULDLUURULURRRRDDLU",
  },
  {
    id: "easy-8",
    tier: "easy",
    // 手ごわさ 1510
    // prettier-ignore
    rows: [
      ".....",
      "..#..",
      "..#..",
      "#....",
      "#.S..",
    ],
    solution: "LURRDRUULURULLLLDRDL",
  },
  {
    id: "normal-1",
    tier: "normal",
    // 手ごわさ 5487
    // prettier-ignore
    rows: [
      "......",
      "......",
      "##....",
      "....##",
      ".S....",
      "......",
    ],
    solution: "DLUURRDDRRRULLUULURRDRUULLLLLDR",
  },
  {
    id: "normal-2",
    tier: "normal",
    // 手ごわさ 7455
    // prettier-ignore
    rows: [
      "......",
      "....#.",
      "....#.",
      "......",
      "#S....",
      "#.....",
    ],
    solution: "DRUULLURULURRDDRUURRDDDDDLLURUL",
  },
  {
    id: "normal-3",
    tier: "normal",
    // 手ごわさ 8973
    // prettier-ignore
    rows: [
      "......",
      "....S.",
      "......",
      "......",
      ".....#",
      "##...#",
    ],
    solution: "URDDDLULUULLLDRRDLLDDRURRDRDLLU",
  },
  {
    id: "normal-4",
    tier: "normal",
    // 手ごわさ 10785
    // prettier-ignore
    rows: [
      "##S...",
      "......",
      "......",
      "......",
      ".....#",
      ".....#",
    ],
    solution: "RDRURDDDLULDDRDLLLLUUUURRDDDLUU",
  },
  {
    id: "normal-5",
    tier: "normal",
    // 手ごわさ 12169
    // prettier-ignore
    rows: [
      "......",
      "......",
      ".##...",
      ".....S",
      ".....#",
      ".....#",
    ],
    solution: "LDDLLLLUUUUURDRURRRDDLULDDLLDRR",
  },
  {
    id: "normal-6",
    tier: "normal",
    // 手ごわさ 13563
    // prettier-ignore
    rows: [
      "#.....",
      "#.....",
      "...#..",
      "..S#..",
      "......",
      "......",
    ],
    solution: "LDRRRUUULLDLLDDDRRRRRUUUUULLLLD",
  },
  {
    id: "normal-7",
    tier: "normal",
    // 手ごわさ 14664
    // prettier-ignore
    rows: [
      "......",
      "......",
      "##..#.",
      "....#.",
      "......",
      "...S..",
    ],
    solution: "LULDLUURRRDRDRUUUUULDLULLLDRRDR",
  },
  {
    id: "normal-8",
    tier: "normal",
    // 手ごわさ 18264
    // prettier-ignore
    rows: [
      "#...##",
      "#.....",
      "......",
      ".....S",
      "......",
      "......",
    ],
    solution: "DDLUULURRULLULLDRDLLDDDRUURDDRU",
  },
  {
    id: "hard-1",
    tier: "hard",
    // 手ごわさ 16103
    // prettier-ignore
    rows: [
      ".......",
      "..#..#.",
      "#.#..#.",
      "#......",
      ".......",
      ".......",
      "....S..",
    ],
    solution: "ULDLLLUURDRUULUULURRRDDRUURRDDDLLLDRRRDDLU",
  },
  {
    id: "hard-2",
    tier: "hard",
    // 手ごわさ 16566
    // prettier-ignore
    rows: [
      "......#",
      "......#",
      ".......",
      ".#.....",
      ".#.....",
      ".......",
      "##S....",
    ],
    solution: "RRRRULLLURRRULLULDLDDLLUUURRULLURRRDRURDDR",
  },
  {
    id: "hard-3",
    tier: "hard",
    // 手ごわさ 17463
    // prettier-ignore
    rows: [
      "......#",
      ".S....#",
      ".##....",
      ".......",
      ".......",
      "......#",
      "......#",
    ],
    solution: "RULLDDDDDDRRRUULDLUURRURULURRDDDLDDDRUURUU",
  },
  {
    id: "hard-4",
    tier: "hard",
    // 手ごわさ 19288
    // prettier-ignore
    rows: [
      ".......",
      ".#..##.",
      ".#S....",
      "....#..",
      "....#..",
      ".......",
      ".......",
    ],
    solution: "URDRRDDDLLUULDDDRRRRUUUUUULLLLLLDDDRDDDLUU",
  },
  {
    id: "hard-5",
    tier: "hard",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "S......",
      ".......",
      "..##...",
      ".......",
      ".#.....",
      ".#..#..",
      "....#..",
    ],
    solution: "DDRDLDDDRRRULUURDRURDDDRUUUUUULDDLUULDLULD",
  },
  {
    id: "hard-6",
    tier: "hard",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      ".......",
      ".#.....",
      ".#.....",
      ".......",
      "..##.##",
      "...S...",
      ".......",
    ],
    solution: "LLLDRRRRRRULLUUURDRUUULDLULLLLDDDDRURUURDD",
  },
  {
    id: "hard-7",
    tier: "hard",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      ".......",
      ".......",
      "..S....",
      "...#...",
      "...#...",
      "#......",
      "#......",
    ],
    solution: "RRDDRUUULLLLDDRDLLUUUURRRRRRDDDDDLLLLLDRRRRR",
  },
  {
    id: "hard-8",
    tier: "hard",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      ".......",
      ".##....",
      ".......",
      "##.....",
      ".......",
      "......#",
      "S.....#",
    ],
    solution: "UURDDRRRRULURRULLLDDLUUULLUURRRDDRRRUULLDR",
  },
  {
    id: "expert-1",
    tier: "expert",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "#.......#",
      "#....#..#",
      ".....#...",
      "...#.....",
      "...#S....",
      "....#....",
      "....#....",
      ".........",
      ".........",
    ],
    solution: "URRUURULLLLLLDRRRDLLDDLDDDRUURDDRRRRUULDLUURRUURDDDDDDLLLLLLLLUUUUUURD",
  },
  {
    id: "expert-2",
    tier: "expert",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "..##.....",
      ".........",
      ".........",
      "...##....",
      ".........",
      "....##...",
      ".##.S....",
      ".........",
      "##.......",
    ],
    solution: "DDRUURDDRRULURUUUUUULDDDDDLUULDLLLLDRRDDDLULLUUUUUUURDDDRUURDRRULURRDD",
  },
  {
    id: "expert-3",
    tier: "expert",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "........#",
      "........#",
      ".#.......",
      ".#.....S.",
      "......##.",
      ".........",
      ".##......",
      "......##.",
      ".........",
    ],
    solution: "LLDDRRDLLDLLURUUULDDLLLDDDRURDRRRRRRUUUUUULLLURRULLLLLDLULDDDDRRUURRUL",
  },
  {
    id: "expert-4",
    tier: "expert",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "........#",
      ".....##.#",
      "........S",
      ".........",
      "...##....",
      ".........",
      ".........",
      "...##.##.",
      ".........",
    ],
    solution: "LUULLLLLDDRURDDLLDDRRRRDRUULLUURDRRDDDDDLLLLLLULDLUUUUUUUURDDDDDDRRRRD",
  },
  {
    id: "expert-5",
    tier: "expert",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "........#",
      "........#",
      "....#....",
      "....#....",
      "......##.",
      ".........",
      "...##...S",
      "........#",
      "........#",
    ],
    solution: "UUUULDLUURULLDDDDDDDRUURDDDLLLULDLLLUUUURRUUULDDLUUURRRRDLDDDRDLLLDDRU",
  },
  {
    id: "expert-6",
    tier: "expert",
    // 手ごわさ 20000
    // prettier-ignore
    rows: [
      "......#..",
      "......#..",
      ".........",
      "##..##...",
      "..S......",
      ".........",
      ".#.......",
      ".#.......",
      ".......##",
    ],
    solution: "UURDDDDDLUULULDDDDRRRRRRULLUUURDDRURDDRUUULLURRUUULDDLLLULLLDLUURRRRRD",
  },
];
