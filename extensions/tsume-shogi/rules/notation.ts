// extensions/tsume-shogi/rules/notation.ts
//
// 局面と指し手の書き方。問題は SFEN（将棋の局面の標準の書き方）、解は USI 形式の指し手（"2c2b+" / "G*5b"）で書く。
// 画面の棋譜は日本語（"▲２二金打" / "△同玉"）。
//
// SFEN: 一段目から九段目まで、各段を 9 筋 → 1 筋の順に書く。大文字が先手（攻め方）、小文字が後手（玉方）、
// 数字は空きマスの数、"+" は成り駒。持ち駒は攻め方の分だけ読む（玉方の持ち駒は残り全部）。
import {
  OU,
  PROMOTE,
  emptyHand,
  inPromotionZone,
  toIndex,
  xOf,
  yOf,
  type Hand,
  type Move,
  type Side,
} from "@engine/ext-tsume-shogi/rules/board";

const LETTERS = ["", "P", "L", "N", "S", "G", "B", "R", "K"];
const PROMOTED_LETTERS: Record<number, string> = {
  9: "P",
  10: "L",
  11: "N",
  12: "S",
  13: "B",
  14: "R",
};
const PROMOTED_BY_LETTER: Record<string, number> = { P: 9, L: 10, N: 11, S: 12, B: 13, R: 14 };

/** 駒の文字（大文字）から駒の番号。知らない文字なら 0 */
const pieceOfLetter = (letter: string) => Math.max(0, LETTERS.indexOf(letter.toUpperCase()));

export interface ParsedSfen {
  board: number[];
  /** 攻め方（先手）の持ち駒 */
  hand: Hand;
}

/** SFEN の盤と持ち駒（"<盤> <持ち駒>"。手番などの続きは無視する）を読む。書き方が違えば例外 */
export function parseSfen(sfen: string): ParsedSfen {
  const [boardPart, handPart = "-"] = sfen.trim().split(/\s+/);
  const ranks = (boardPart ?? "").split("/");
  if (ranks.length !== 9) throw new Error(`SFEN must have 9 ranks: ${sfen}`);
  const board: number[] = [];
  for (const rank of ranks) {
    const row: number[] = [];
    for (let i = 0; i < rank.length; i++) {
      const ch = rank[i]!;
      if (/[1-9]/.test(ch)) {
        for (let n = 0; n < Number(ch); n++) row.push(0);
        continue;
      }
      const promoted = ch === "+";
      const letter = promoted ? rank[++i] : ch;
      if (!letter) throw new Error(`Bad SFEN: ${sfen}`);
      const type = promoted ? PROMOTED_BY_LETTER[letter.toUpperCase()] : pieceOfLetter(letter);
      if (!type) throw new Error(`Bad SFEN piece "${letter}": ${sfen}`);
      row.push(letter === letter.toUpperCase() ? type : -type);
    }
    if (row.length !== 9) throw new Error(`SFEN rank must have 9 squares: ${rank}`);
    board.push(...row);
  }
  const hand = emptyHand();
  if (handPart !== "-") {
    for (const [, count, letter] of handPart.matchAll(/(\d*)([A-Za-z])/g)) {
      const type = pieceOfLetter(letter!);
      if (!type || type === OU) throw new Error(`Bad SFEN hand: ${handPart}`);
      // 小文字は玉方の持ち駒。玉方は残り全部を持つので読まない
      if (letter === letter!.toUpperCase()) hand[type]! += count ? Number(count) : 1;
    }
  }
  return { board, hand };
}

/** 盤と攻め方の持ち駒を SFEN（"<盤> <持ち駒>"）にする */
export function formatSfen(board: readonly number[], hand: Hand): string {
  const ranks: string[] = [];
  for (let y = 0; y < 9; y++) {
    let rank = "";
    let empty = 0;
    for (let x = 0; x < 9; x++) {
      const v = board[toIndex(x, y)]!;
      if (v === 0) {
        empty++;
        continue;
      }
      if (empty) rank += String(empty);
      empty = 0;
      const type = Math.abs(v);
      const letter = PROMOTED_LETTERS[type] ? `+${PROMOTED_LETTERS[type]}` : LETTERS[type]!;
      rank += v > 0 ? letter : letter.toLowerCase();
    }
    if (empty) rank += String(empty);
    ranks.push(rank);
  }
  // 持ち駒は飛角金銀桂香歩の順
  const handText = [7, 6, 5, 4, 3, 2, 1]
    .filter((t) => hand[t])
    .map((t) => `${hand[t]! > 1 ? hand[t] : ""}${LETTERS[t]}`)
    .join("");
  return `${ranks.join("/")} ${handText || "-"}`;
}

/** マス（index）を USI の書き方（"7g"）にする */
export const usiSquare = (i: number) => `${9 - xOf(i)}${"abcdefghi"[yOf(i)]}`;

function parseUsiSquare(text: string): number | undefined {
  const file = Number(text[0]);
  const rank = "abcdefghi".indexOf(text[1] ?? "");
  if (!(file >= 1 && file <= 9) || rank < 0) return undefined;
  return toIndex(9 - file, rank);
}

/** USI の指し手（"7g7f" / "2c2b+" / "G*5b"）を読む。書き方が違えば undefined */
export function parseUsiMove(text: string): Move | undefined {
  const drop = /^([PLNSGBR])\*([1-9][a-i])$/.exec(text);
  if (drop) {
    const to = parseUsiSquare(drop[2]!);
    return to === undefined ? undefined : { piece: pieceOfLetter(drop[1]!), to };
  }
  const move = /^([1-9][a-i])([1-9][a-i])(\+?)$/.exec(text);
  if (!move) return undefined;
  const from = parseUsiSquare(move[1]!);
  const to = parseUsiSquare(move[2]!);
  if (from === undefined || to === undefined) return undefined;
  return { from, to, promote: move[3] === "+" };
}

export function formatUsiMove(move: Move): string {
  if (move.from === undefined) return `${LETTERS[move.piece!]}*${usiSquare(move.to)}`;
  return `${usiSquare(move.from)}${usiSquare(move.to)}${move.promote ? "+" : ""}`;
}

/** 左右を入れ替えたマス（9 筋 ↔ 1 筋） */
export const mirrorSquare = (i: number) => toIndex(8 - xOf(i), yOf(i));

export const mirrorBoard = (board: readonly number[]) =>
  board.map((_, i) => board[mirrorSquare(i)]!);

export const mirrorMove = (move: Move): Move => ({
  ...move,
  to: mirrorSquare(move.to),
  ...(move.from === undefined ? {} : { from: mirrorSquare(move.from) }),
});

// --- 日本語の棋譜 ---

export const PIECE_KANJI = [
  "",
  "歩",
  "香",
  "桂",
  "銀",
  "金",
  "角",
  "飛",
  "玉",
  "と",
  "成香",
  "成桂",
  "成銀",
  "馬",
  "龍",
];
/** 盤に描く 1 文字の駒の名前 */
export const PIECE_GLYPH = [
  "",
  "歩",
  "香",
  "桂",
  "銀",
  "金",
  "角",
  "飛",
  "玉",
  "と",
  "杏",
  "圭",
  "全",
  "馬",
  "龍",
];

const FILE_DIGITS = "０１２３４５６７８９";
const RANK_KANJI = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

/** マスの日本語の書き方（"２二"） */
export const kifuSquare = (i: number) => `${FILE_DIGITS[9 - xOf(i)]}${RANK_KANJI[yOf(i)]}`;

/**
 * 1 手の日本語の棋譜（"▲２二金打" / "△同玉" / "▲３三桂成"）。board は指す前の盤、prevTo は直前の手の行き先。
 * 同じ駒が 2 枚以上行けるときの「右・左・上・引」などは付けない
 */
export function formatKifu(
  board: readonly number[],
  move: Move,
  side: Side,
  prevTo?: number,
): string {
  const mark = side === 1 ? "▲" : "△";
  const where = move.to === prevTo ? "同" : kifuSquare(move.to);
  if (move.from === undefined) {
    // 打たなくても盤上の駒が行けるときに区別する「打」。分かりやすさのため、打つ手には必ず付ける
    return `${mark}${where}${PIECE_KANJI[move.piece!]}打`;
  }
  const type = Math.abs(board[move.from]!);
  const canPromote =
    PROMOTE[type] !== undefined &&
    (inPromotionZone(yOf(move.from), side) || inPromotionZone(yOf(move.to), side));
  const suffix = move.promote ? "成" : canPromote ? "不成" : "";
  return `${mark}${where}${PIECE_KANJI[type]}${suffix}`;
}
