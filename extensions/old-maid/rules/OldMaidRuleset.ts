// extensions/old-maid/rules/OldMaidRuleset.ts
// ババ抜き（ジョーカー 1 枚入りの 53 枚）。作成オプション jiji でジジ抜き（ジョーカーなしの 52 枚から
// 1 枚を誰にも見せずに抜く）にもなる。
//
// 進行:
// - 全員に配り切り、同じ数字の 2 枚組を自動で捨てる（4 枚あれば 2 組）
// - 手番のプレイヤーは、自分の次の「まだ手札が残っている」プレイヤーの手札から位置を指定して 1 枚引く（DRAW）。
//   引いたカードで 2 枚組ができれば自動で捨てる。引かれた人が次の手番になる（その人が上がっていればさらに次）
// - 手札が無くなったら上がり。最後の 1 人が負け（ババ抜きはジョーカー、ジジ抜きは抜いたカードと同じ数字の最後の 1 枚を持つ）
//
// 秘匿: 手札は本人にだけ見え、他人には枚数ぶんの "?" が届く。引く側は位置しか選べないので、並びから中身が
// 推測できないよう、引いたカードは乱数で決めた位置に差し込む（手札を整列したままにしない。表示の整列は画面側で行う）。
// ジジ抜きで抜いたカードは誰にも見えず、終局時に revealedJiji で公開する。
import { z } from "zod";
import {
  createSecret,
  isSecret,
  requireRng,
  type BaseGameAction,
  type BaseGameState,
  type GameResult,
  type GameRuleset,
  type IGameRNG,
  type Secret,
} from "@engine/sdk";

/** "AS"（スペードの A）, "TH"（ハートの 10）… のようにランク + スート。ジョーカーは "JR" */
export type Card = string;

export type OldMaidVariant = "babanuki" | "jijinuki";

export const JOKER: Card = "JR";
export const MAX_PLAYERS = 4;

export interface OldMaidDraw {
  drawerId: string;
  fromId: string;
  /** 引いた位置（引かれた人の手札の何枚目か） */
  index: number;
  /** 引いたカードで 2 枚組ができて捨てたとき、その 2 枚（捨て札は公開なので全員に見える）。できなければ null */
  pair: Card[] | null;
}

export interface OldMaidState extends BaseGameState {
  variant: OldMaidVariant;
  /** 着席順（引く順） */
  playerIds: string[];
  /** 各プレイヤーの手札。並びは引かれる位置そのもの */
  hands: Record<string, Secret<Card[]>>;
  /** 捨てた 2 枚組（公開） */
  discards: Card[];
  /** ジジ抜きで抜いたカード。誰にも見えない（ババ抜きでは null） */
  jiji: Secret<Card | null>;
  /** 終局時に公開する抜いたカード */
  revealedJiji: Card | null;
  /** 上がった順 */
  finished: string[];
  /** 最後まで残った人（終局後） */
  loserId: string | null;
  /** 直前の引き（画面の演出用） */
  lastDraw: OldMaidDraw | null;
}

export interface OldMaidAction extends BaseGameAction {
  type: "START" | "DRAW";
  /** DRAW: 引く位置（相手の手札の何枚目か、0 始まり） */
  index?: number;
}

export interface OldMaidOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  playerIds?: string[];
  /** ジジ抜きにするか（既定 false = ババ抜き） */
  jiji?: boolean;
}

// --- カード ---

const SUITS = ["S", "H", "D", "C"] as const;
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K"] as const;

/** 未シャッフルの山札。ババ抜きはジョーカー 1 枚入りの 53 枚、ジジ抜きは 52 枚 */
export function buildDeck(variant: OldMaidVariant): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(`${r}${s}`);
  if (variant === "babanuki") deck.push(JOKER);
  return deck;
}

/** 2 枚組の判定に使う数字。ジョーカーは相手が無いので固有の値 */
export function rankOf(card: Card): string {
  return card === JOKER ? JOKER : card.charAt(0);
}

function shuffle(cards: Card[], rng: IGameRNG): Card[] {
  const out = [...cards];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** 同じ数字の 2 枚組を前から順に捨てる。残りの並びは保つ */
function discardPairs(hand: Card[]): { rest: Card[]; pairs: Card[] } {
  const firstIndexByRank = new Map<string, number>();
  const removed = new Set<number>();
  hand.forEach((card, i) => {
    const rank = rankOf(card);
    if (rank === JOKER) return;
    const j = firstIndexByRank.get(rank);
    if (j === undefined) {
      firstIndexByRank.set(rank, i);
    } else {
      removed.add(i).add(j);
      firstIndexByRank.delete(rank);
    }
  });
  return {
    rest: hand.filter((_, i) => !removed.has(i)),
    pairs: hand.filter((_, i) => removed.has(i)),
  };
}

function handSecret(playerId: string, cards: Card[]): Secret<Card[]> {
  return createSecret(
    cards,
    [playerId],
    cards.map(() => "?"),
  );
}

/**
 * 手札（マスク前は Secret、クライアントに届くマスク後は "?" の配列）の枚数。
 * 画面が useGameSession で合法手を求めるときはマスク後の状態が来るので、どちらでも数えられるようにする
 */
export function handSize(hand: Secret<Card[]> | Card[] | undefined): number {
  if (!hand) return 0;
  return isSecret(hand) ? hand.value.length : hand.length;
}

function holdersOf(state: OldMaidState): string[] {
  return state.playerIds.filter((id) => handSize(state.hands[id]) > 0);
}

/** 着席順で playerId の次にいる、まだ手札の残っているプレイヤー（自分しか残っていなければ null） */
export function nextHolder(state: OldMaidState, playerId: string): string | null {
  const n = state.playerIds.length;
  const start = state.playerIds.indexOf(playerId);
  for (let k = 1; k < n; k++) {
    const id = state.playerIds[(start + k) % n]!;
    if (handSize(state.hands[id]) > 0) return id;
  }
  return null;
}

/** 配札して最初の 2 枚組を捨て、手札の無くなった人を上がりにし、最初の手番を決める */
function deal(state: OldMaidState, playerIds: string[], rng: IGameRNG): void {
  let deck = shuffle(buildDeck(state.variant), rng);
  if (state.variant === "jijinuki") {
    state.jiji = createSecret<Card | null>(deck[0]!, [], "?");
    deck = deck.slice(1);
  }
  const raw: Record<string, Card[]> = Object.fromEntries(playerIds.map((id) => [id, []]));
  deck.forEach((card, i) => raw[playerIds[i % playerIds.length]!]!.push(card));

  state.playerIds = playerIds;
  state.discards = [];
  state.finished = [];
  for (const id of playerIds) {
    const { rest, pairs } = discardPairs(raw[id]!);
    state.hands[id] = handSecret(id, rest);
    state.discards.push(...pairs);
    if (rest.length === 0) state.finished.push(id);
  }
  const first = playerIds.find((id) => handSize(state.hands[id]) > 0);
  state.activePlayers = first ? [first] : [];
  state.status = "PLAYING";
}

function seatedPlayers(state: OldMaidState): string[] {
  return Object.values(state.players || {}).filter(
    (p): p is string => typeof p === "string" && p.length > 0,
  );
}

function isValid(state: OldMaidState, action: OldMaidAction): boolean {
  if (action.type === "START") {
    return state.status === "WAITING" && seatedPlayers(state).length >= 2;
  }
  if (action.type !== "DRAW" || state.status !== "PLAYING") return false;
  const pId = action.playerId;
  if (!pId || !state.activePlayers?.includes(pId)) return false;
  const target = nextHolder(state, pId);
  if (!target) return false;
  const index = action.index;
  return (
    typeof index === "number" &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < handSize(state.hands[target])
  );
}

// --- ルールセット本体 ---

export const OldMaidRuleset: GameRuleset<OldMaidState, OldMaidAction, OldMaidOptions> = {
  getInitialState: (options, rng) => {
    const opts = options ?? {};
    const variant: OldMaidVariant = opts.jiji === true ? "jijinuki" : "babanuki";
    const playerIds = (opts.playerIds ?? [])
      .filter((id): id is string => typeof id === "string" && id.length > 0)
      .slice(0, MAX_PLAYERS);

    const state: OldMaidState = {
      status: "WAITING",
      players: {},
      activePlayers: [],
      variant,
      playerIds: [],
      hands: {},
      discards: [],
      jiji: createSecret<Card | null>(null, [], "?"),
      revealedJiji: null,
      finished: [],
      loserId: null,
      lastDraw: null,
    };
    if (playerIds.length >= 2) {
      // 直接 playerIds を渡す構築（テスト・gRPC RL 用）は、その場で配って始める
      state.players = Object.fromEntries(playerIds.map((id) => [id, id]));
      deal(state, playerIds, requireRng(rng));
    } else {
      // ソケットのフロー: 席を用意し、全員そろってから START で配る
      state.players = Object.fromEntries(
        Array.from({ length: MAX_PLAYERS }, (_, i) => [String(i + 1), null]),
      );
    }
    return state;
  },

  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("START") }),
    z.object({ type: z.literal("DRAW"), index: z.number().int().min(0).max(60) }),
  ]),

  isValidAction: isValid,

  reduce: (state, action, rng) => {
    if (!isValid(state, action)) return state;
    const next = structuredClone(state);

    if (action.type === "START") {
      next.hands = {};
      deal(next, seatedPlayers(next), requireRng(rng));
      return next;
    }

    // DRAW
    const drawerId = action.playerId!;
    const fromId = nextHolder(next, drawerId)!;
    const index = action.index!;
    const fromHand = [...next.hands[fromId]!.value];
    const [card] = fromHand.splice(index, 1);
    const drawerHand = [...next.hands[drawerId]!.value];

    let pair: Card[] | null = null;
    const matchIndex =
      rankOf(card!) === JOKER ? -1 : drawerHand.findIndex((c) => rankOf(c) === rankOf(card!));
    if (matchIndex >= 0) {
      pair = [drawerHand[matchIndex]!, card!];
      drawerHand.splice(matchIndex, 1);
      next.discards.push(...pair);
    } else {
      // 並びから引いたカードの位置が分からないよう、乱数で決めた位置に差し込む
      drawerHand.splice(requireRng(rng).nextInt(0, drawerHand.length), 0, card!);
    }

    next.hands[fromId] = handSecret(fromId, fromHand);
    next.hands[drawerId] = handSecret(drawerId, drawerHand);
    next.lastDraw = { drawerId, fromId, index, pair };

    // 同時に上がったら、先に手札の無くなった引かれた側を上とする
    if (fromHand.length === 0) next.finished.push(fromId);
    if (drawerHand.length === 0) next.finished.push(drawerId);

    // 次は引かれた人（上がっていればさらに次の人）
    const nextActive = fromHand.length > 0 ? fromId : nextHolder(next, fromId);
    next.activePlayers = nextActive ? [nextActive] : [];
    return next;
  },

  checkWinCondition: (state): GameResult => {
    // 開始前だけは決着なし。終局した状態でも（勝者の記録・レーティングのために）評価し直されるので、
    // status が FINISHED でも中身で判定する
    if (state.status === "WAITING") return { isFinished: false };
    const holders = holdersOf(state);
    if (holders.length > 1) return { isFinished: false };
    const loserId = holders[0] ?? null;
    return {
      isFinished: true,
      winnerIds: state.playerIds.filter((id) => id !== loserId),
      message: loserId ? `${loserId} is the Old Maid!` : "Game over",
    };
  },

  applyWinResult: (state, result) => {
    const next = structuredClone(state);
    const loserId = holdersOf(state)[0] ?? null;
    next.status = "FINISHED";
    next.activePlayers = [];
    next.loserId = loserId;
    next.message = result.message;
    // 終局後は残った手札と抜いたカードを公開する
    next.revealedJiji = state.jiji.value;
    for (const id of next.playerIds) {
      next.hands[id] = createSecret(next.hands[id]!.value, ["*"]);
    }
    return next;
  },

  getLegalActions: (state, playerId) => {
    if (state.status !== "PLAYING" || !state.activePlayers?.includes(playerId)) return [];
    const target = nextHolder(state, playerId);
    if (!target) return [];
    return Array.from({ length: handSize(state.hands[target]) }, (_, index) => ({
      type: "DRAW" as const,
      index,
      playerId,
    }));
  },
};

/** ロビーの「ジジ抜き」: 作成オプションに関わらずジジ抜きで始める */
export const JijinukiRuleset: GameRuleset<OldMaidState, OldMaidAction, OldMaidOptions> = {
  ...OldMaidRuleset,
  getInitialState: (options, rng) =>
    OldMaidRuleset.getInitialState({ ...options, jiji: true }, rng),
};
