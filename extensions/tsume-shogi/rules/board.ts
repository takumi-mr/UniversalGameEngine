// extensions/tsume-shogi/rules/board.ts
//
// 詰将棋のための将棋の盤と指し手。盤の表し方は将棋（@engine/ext-shogi）と同じで、
// 81 マス（index = 段 × 9 + 列。列 0 が 9 筋、段 0 が一段目）に駒の番号を入れ、先手（攻め方）が正、後手（玉方）が負。
// 詰将棋は探索（solver.ts）で何万局面も調べるので、利きは玉から逆にたどって速く調べる。
//
// 持ち駒は駒の番号（1〜7）を index にした長さ 8 の配列（0 は使わない）。

export const FU = 1;
export const KY = 2;
export const KE = 3;
export const GI = 4;
export const KI = 5;
export const KA = 6;
export const HI = 7;
export const OU = 8;
export const TO = 9;
export const NY = 10;
export const NK = 11;
export const NG = 12;
export const UM = 13;
export const RY = 14;

/** 先手（攻め方）が 1、後手（玉方）が -1 */
export type Side = 1 | -1;

/** 持ち駒。index が駒の番号（1〜7）、値が枚数 */
export type Hand = number[];

export interface Position {
  board: number[];
  hands: { 1: Hand; "-1": Hand };
  /** 手番 */
  turn: Side;
}

/** 指し手。from があれば盤上の駒を動かす、なければ piece を打つ */
export interface Move {
  from?: number;
  to: number;
  piece?: number;
  promote?: boolean;
}

/** 1 組（40 枚）の駒の枚数（玉を除く）。玉方の持ち駒は「残り全部」なのでここから数える */
export const PIECE_TOTALS: Hand = [0, 18, 4, 4, 4, 4, 2, 2];

export const PROMOTE: Record<number, number> = { 1: 9, 2: 10, 3: 11, 4: 12, 6: 13, 7: 14 };
export const DEMOTE: Record<number, number> = { 9: 1, 10: 2, 11: 3, 12: 4, 13: 6, 14: 7 };

/** 成っていない元の駒（取ったときに持ち駒になる駒） */
export const baseOf = (type: number) => DEMOTE[type] ?? type;

type Dir = readonly [number, number];

const GOLD: Dir[] = [
  [0, -1],
  [-1, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];
const DIAG: Dir[] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];
const ORTHO: Dir[] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

/** 駒の動き（先手から見た向き。dy が負が前）。step は 1 マス、slide はどこまでも */
const MOVES: Record<number, { step: Dir[]; slide: Dir[] }> = {
  [FU]: { step: [[0, -1]], slide: [] },
  [KY]: { step: [], slide: [[0, -1]] },
  [KE]: {
    step: [
      [-1, -2],
      [1, -2],
    ],
    slide: [],
  },
  [GI]: { step: [[0, -1], ...DIAG], slide: [] },
  [KI]: { step: GOLD, slide: [] },
  [KA]: { step: [], slide: DIAG },
  [HI]: { step: [], slide: ORTHO },
  [OU]: { step: [...ORTHO, ...DIAG], slide: [] },
  [TO]: { step: GOLD, slide: [] },
  [NY]: { step: GOLD, slide: [] },
  [NK]: { step: GOLD, slide: [] },
  [NG]: { step: GOLD, slide: [] },
  [UM]: { step: ORTHO, slide: DIAG },
  [RY]: { step: DIAG, slide: ORTHO },
};

const dirKey = (dx: number, dy: number) => (dx + 2) * 5 + (dy + 2);
/** 駒ごとに「その向きへ 1 マス / どこまでも動けるか」を引ける表 */
const STEP_SET = new Map<number, Set<number>>();
const SLIDE_SET = new Map<number, Set<number>>();
for (const [type, { step, slide }] of Object.entries(MOVES)) {
  STEP_SET.set(Number(type), new Set(step.map(([dx, dy]) => dirKey(dx, dy))));
  SLIDE_SET.set(Number(type), new Set(slide.map(([dx, dy]) => dirKey(dx, dy))));
}

const ALL_DIRS: Dir[] = [...ORTHO, ...DIAG];

export const xOf = (i: number) => i % 9;
export const yOf = (i: number) => Math.floor(i / 9);
export const toIndex = (x: number, y: number) => y * 9 + x;
const inBounds = (x: number, y: number) => x >= 0 && x < 9 && y >= 0 && y < 9;

/** side から見た敵陣（成れる段）か */
export const inPromotionZone = (y: number, side: Side) => (side === 1 ? y <= 2 : y >= 6);

/** 行き所のない駒になるか（歩・香は最終段、桂は最終 2 段） */
export function isDeadSquare(type: number, y: number, side: Side): boolean {
  const rank = side === 1 ? y : 8 - y;
  if (type === FU || type === KY) return rank === 0;
  if (type === KE) return rank <= 1;
  return false;
}

export const emptyHand = (): Hand => [0, 0, 0, 0, 0, 0, 0, 0];

export const findKing = (board: readonly number[], side: Side) => board.indexOf(OU * side);

/** sq のマスに by の駒が利いているか（玉から逆にたどる） */
export function isAttacked(board: readonly number[], sq: number, by: Side): boolean {
  const x = xOf(sq);
  const y = yOf(sq);
  for (const [dx, dy] of ALL_DIRS) {
    let nx = x + dx;
    let ny = y + dy;
    let dist = 1;
    while (inBounds(nx, ny)) {
      const v = board[toIndex(nx, ny)]!;
      if (v !== 0) {
        if (Math.sign(v) === by) {
          // その駒から sq への向き（駒の持ち主から見た向きに直す）
          const key = dirKey(-dx, -dy * by);
          const type = Math.abs(v);
          if (dist === 1 && STEP_SET.get(type)!.has(key)) return true;
          if (SLIDE_SET.get(type)!.has(key)) return true;
        }
        break;
      }
      nx += dx;
      ny += dy;
      dist++;
    }
  }
  // 桂: by の桂は (px ± 1, py - 2·by) に利くので、sq に利く桂は (x ∓ 1, y + 2·by) にいる
  const ky = y + 2 * by;
  for (const kx of [x - 1, x + 1]) {
    if (inBounds(kx, ky) && board[toIndex(kx, ky)] === KE * by) return true;
  }
  return false;
}

/** side の玉に王手がかかっているか（玉がいなければ false） */
export function isInCheck(board: readonly number[], side: Side): boolean {
  const king = findKing(board, side);
  return king !== -1 && isAttacked(board, king, -side as Side);
}

/** from の駒が動けるマス（自分の駒があるマスを除く。王手放置は考えない） */
export function destinations(board: readonly number[], from: number): number[] {
  const v = board[from]!;
  if (v === 0) return [];
  const side = Math.sign(v) as Side;
  const { step, slide } = MOVES[Math.abs(v)]!;
  const x = xOf(from);
  const y = yOf(from);
  const out: number[] = [];
  for (const [dx, dy] of step) {
    const nx = x + dx;
    const ny = y + dy * side;
    if (!inBounds(nx, ny)) continue;
    const t = board[toIndex(nx, ny)]!;
    if (t === 0 || Math.sign(t) !== side) out.push(toIndex(nx, ny));
  }
  for (const [dx, dy] of slide) {
    let nx = x + dx;
    let ny = y + dy * side;
    while (inBounds(nx, ny)) {
      const t = board[toIndex(nx, ny)]!;
      if (t === 0) out.push(toIndex(nx, ny));
      else {
        if (Math.sign(t) !== side) out.push(toIndex(nx, ny));
        break;
      }
      nx += dx;
      ny += dy * side;
    }
  }
  return out;
}

/** 二歩になるか（x 列に side の歩がある） */
function hasPawnOnFile(board: readonly number[], x: number, side: Side): boolean {
  for (let y = 0; y < 9; y++) if (board[toIndex(x, y)] === FU * side) return true;
  return false;
}

/** 指し手を当てた盤（持ち駒・手番は扱わない）。合法かどうかは確かめない */
function boardAfter(board: readonly number[], move: Move, side: Side): number[] {
  const next = [...board];
  if (move.from === undefined) next[move.to] = move.piece! * side;
  else {
    const v = next[move.from]!;
    next[move.from] = 0;
    next[move.to] = move.promote ? PROMOTE[Math.abs(v)]! * side : v;
  }
  return next;
}

/** 指し手を当てた局面（手番も替わる）。合法かどうかは確かめない */
export function applyMove(pos: Position, move: Move): Position {
  const side = pos.turn;
  const hands = { 1: [...pos.hands[1]], "-1": [...pos.hands[-1]] };
  if (move.from === undefined) hands[side][move.piece!]!--;
  else {
    const captured = pos.board[move.to]!;
    if (captured !== 0) hands[side][baseOf(Math.abs(captured))]!++;
  }
  return { board: boardAfter(pos.board, move, side), hands, turn: -side as Side };
}

/** side の type の駒を打つと target に利く空きマス（打って王手になるマス） */
function dropCheckSquares(board: readonly number[], target: number, type: number, side: Side) {
  const out: number[] = [];
  const x = xOf(target);
  const y = yOf(target);
  for (const [dx, dy] of ALL_DIRS) {
    // そのマスの駒から target への向き（駒の持ち主から見た向き）
    const key = dirKey(-dx, -dy * side);
    const step = STEP_SET.get(type)!.has(key);
    const slide = SLIDE_SET.get(type)!.has(key);
    if (!step && !slide) continue;
    let nx = x + dx;
    let ny = y + dy;
    let dist = 1;
    while (inBounds(nx, ny) && board[toIndex(nx, ny)] === 0 && (slide || dist === 1)) {
      out.push(toIndex(nx, ny));
      nx += dx;
      ny += dy;
      dist++;
    }
  }
  if (type === KE) {
    const ky = y + 2 * side;
    for (const kx of [x - 1, x + 1]) {
      if (inBounds(kx, ky) && board[toIndex(kx, ky)] === 0) out.push(toIndex(kx, ky));
    }
  }
  return out;
}

/** 打てるマスか（行き所のない駒・二歩） */
const canDropAt = (board: readonly number[], piece: number, to: number, side: Side) =>
  !isDeadSquare(piece, yOf(to), side) && !(piece === FU && hasPawnOnFile(board, xOf(to), side));

/** 盤上の駒を動かす手（成れるときは「成る」「成らない」の両方。行き所がなくなるなら成るだけ） */
function boardMoves(board: readonly number[], side: Side): Move[] {
  const moves: Move[] = [];
  for (let from = 0; from < 81; from++) {
    const v = board[from]!;
    if (v === 0 || Math.sign(v) !== side) continue;
    const type = Math.abs(v);
    const fromY = yOf(from);
    for (const to of destinations(board, from)) {
      const toY = yOf(to);
      const canPromote =
        PROMOTE[type] !== undefined && (inPromotionZone(fromY, side) || inPromotionZone(toY, side));
      if (canPromote) moves.push({ from, to, promote: true });
      if (!isDeadSquare(type, toY, side)) moves.push({ from, to, promote: false });
    }
  }
  return moves;
}

/**
 * work（書き換えてよい盤）に指し手を仮に当てて test を調べ、元に戻す。
 * 探索では 1 局面で何十手も試すので、盤を毎回複製しない
 */
function tryMove(work: number[], move: Move, side: Side, test: (board: number[]) => boolean) {
  const from = move.from;
  const before = work[move.to]!;
  const moved = from === undefined ? 0 : work[from]!;
  if (from === undefined) work[move.to] = move.piece! * side;
  else {
    work[from] = 0;
    work[move.to] = move.promote ? PROMOTE[Math.abs(moved)]! * side : moved;
  }
  const result = test(work);
  work[move.to] = before;
  if (from !== undefined) work[from] = moved;
  return result;
}

/**
 * side の玉に王手している駒の数と、合駒で王手を防げるマス（王手が離れた飛び駒 1 枚からのときだけ、その間の空きマス）。
 * 王手している駒があり得るマス（8 方向の筋で最初にぶつかる駒と、桂の位置）も返す
 */
function checkInfo(board: readonly number[], king: number, side: Side) {
  const enemy = -side as Side;
  const x = xOf(king);
  const y = yOf(king);
  let checkers = 0;
  let blocks: number[] = [];
  const candidates: number[] = [];
  for (const [dx, dy] of ALL_DIRS) {
    const between: number[] = [];
    let nx = x + dx;
    let ny = y + dy;
    while (inBounds(nx, ny) && board[toIndex(nx, ny)] === 0) {
      between.push(toIndex(nx, ny));
      nx += dx;
      ny += dy;
    }
    if (!inBounds(nx, ny)) continue;
    const sq = toIndex(nx, ny);
    candidates.push(sq);
    const v = board[sq]!;
    if (Math.sign(v) !== enemy) continue;
    const key = dirKey(-dx, -dy * enemy);
    const type = Math.abs(v);
    if (SLIDE_SET.get(type)!.has(key)) {
      checkers++;
      blocks = between;
    } else if (between.length === 0 && STEP_SET.get(type)!.has(key)) checkers++;
  }
  // 相手の桂は (玉の筋 ± 1, 玉の段 - 2·side) にいる
  const ky = y - 2 * side;
  for (const kx of [x - 1, x + 1]) {
    if (!inBounds(kx, ky)) continue;
    candidates.push(toIndex(kx, ky));
    if (board[toIndex(kx, ky)] === KE * enemy) checkers++;
  }
  return { checkers, blocks: checkers === 1 ? blocks : [], candidates };
}

/** 手番側の指し手のうち、反則でないもの（二歩・行き所のない駒・王手放置）。打ち歩詰めは除かない */
function pseudoLegalMoves(pos: Position): Move[] {
  const { board, turn: side } = pos;
  const enemy = -side as Side;
  const king = findKing(board, side);
  const check = king === -1 ? undefined : checkInfo(board, king, side);
  let moves = boardMoves(board, side);
  let dropSquares: number[];
  if (check && check.checkers > 0) {
    // 王手を防げるのは、玉が動く・王手している駒を取る・間に駒を入れる手だけ。
    // 打つ手は、離れた飛び駒 1 枚からの王手の間に打つ手だけで、打てば必ず防げる
    const useful = new Set([...check.blocks, ...check.candidates]);
    moves = moves.filter((m) => m.from === king || useful.has(m.to));
    dropSquares = check.blocks;
  } else {
    dropSquares = board.flatMap((v, i) => (v === 0 ? [i] : []));
  }
  const work = [...board];
  const legal =
    king === -1
      ? moves
      : moves.filter((m) =>
          tryMove(work, m, side, (b) => !isAttacked(b, m.from === king ? m.to : king, enemy)),
        );
  const hand = pos.hands[side];
  for (let piece = FU; piece <= HI; piece++) {
    if (!hand[piece]) continue;
    // 王手されていないときの打つ手は、もともと玉に利いていないので王手放置にならない
    for (const to of dropSquares) if (canDropAt(board, piece, to, side)) legal.push({ to, piece });
  }
  return legal;
}

/** 手番側に指せる手があるか（打ち歩詰めの判定用。打ち歩詰め自体は考えない） */
const hasAnyMove = (pos: Position) => pseudoLegalMoves(pos).length > 0;

/** 打ち歩詰め: 歩を打って王手し、相手が逃げられない */
export function isDropPawnMate(pos: Position, move: Move): boolean {
  if (move.from !== undefined || move.piece !== FU) return false;
  const next = applyMove(pos, move);
  return isInCheck(next.board, next.turn) && !hasAnyMove(next);
}

/** 手番側の合法手 */
export function legalMoves(pos: Position): Move[] {
  return pseudoLegalMoves(pos).filter((m) => !isDropPawnMate(pos, m));
}

/** 手番側の、相手の玉に王手をかける合法手（詰将棋の攻め方はこれしか指せない） */
export function checkingMoves(pos: Position): Move[] {
  const { board, turn: side } = pos;
  const enemy = -side as Side;
  const target = findKing(board, enemy);
  if (target === -1) return [];
  const work = [...board];
  const moves = boardMoves(board, side).filter((m) =>
    tryMove(work, m, side, (b) => isAttacked(b, target, side)),
  );
  const hand = pos.hands[side];
  for (let piece = FU; piece <= HI; piece++) {
    if (!hand[piece]) continue;
    for (const to of dropCheckSquares(board, target, piece, side)) {
      if (canDropAt(board, piece, to, side)) moves.push({ to, piece });
    }
  }
  const own = findKing(board, side);
  return moves.filter(
    (m) =>
      (own === -1 ||
        tryMove(work, m, side, (b) => !isAttacked(b, m.from === own ? m.to : own, enemy))) &&
      !isDropPawnMate(pos, m),
  );
}

export const sameMove = (a: Move, b: Move) =>
  a.to === b.to &&
  a.from === b.from &&
  (a.from === undefined ? a.piece === b.piece : !!a.promote === !!b.promote);

/** 局面を同一性の判定に使う文字列にする */
export const positionKey = (pos: Position) =>
  `${pos.board.join(",")}|${pos.hands[1].join("")}|${pos.hands[-1].join("")}|${pos.turn}`;

/** 盤と攻め方の持ち駒から、玉方の持ち駒（残り全部）を数える */
export function remainingPieces(board: readonly number[], attackerHand: Hand): Hand {
  const rest = PIECE_TOTALS.map((n, i) => n - (attackerHand[i] ?? 0));
  for (const v of board) {
    const type = baseOf(Math.abs(v));
    if (v !== 0 && type !== OU) rest[type]!--;
  }
  return rest;
}
