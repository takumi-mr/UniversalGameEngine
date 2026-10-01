// extensions/daifugo/rules/DaifugoRuleset.ts
import { z } from "zod";
import {
  requireRng,
  createSecret,
  type Secret,
  type BaseGameState,
  type BaseGameAction,
  type GameRuleset,
  type IGameRNG,
} from "@engine/sdk";

export type Card = string;

export interface DaifugoState extends BaseGameState {
  playerIds: string[]; // 参加プレイヤー（通常4人など）
  hands: Record<string, Secret<Card[]>>; // 各プレイヤーの手札

  // トリック（場）の状態
  tableCards: Card[]; // 現在場に出ているカード
  playedCards: Card[]; // これまでに出された全カード（AI の推論用）
  lastPlayedPlayerId: string | null; // 最後にカードを出したプレイヤー（場を流す判定に使用）
  passedPlayers: string[]; // 現在のトリックでパスしたプレイヤー

  // 進行状態
  turnIndex: number; // 現在の手番のインデックス
  ranks: string[]; // あがったプレイヤーのリスト（1位、2位...の順）

  // --- ローカルルール（フィーチャーフラグ） ---
  // オプションで有効化された場合、開始時に true が焼き込まれる。以後 reduce 等は
  // options ではなく必ずこの state フィールドを参照する（決定論のため）。
  kakumei: boolean; // 革命ルールが有効か（4枚以上の同ランク出しで強弱が反転する）
  revolution: boolean; // 現在「革命」が発動中か（3〜2の強弱が反転している状態）
  eightGiri: boolean; // 8切りルールが有効か（8を出すと場が流れ、続けて手番を持てる）
}

export interface DaifugoAction extends BaseGameAction {
  type: "PLAY" | "PASS" | "START";
  cards?: Card[]; // PLAYの場合に出すカードの配列
}

export interface DaifugoOptions {
  // エンジンのシード（serverSeed / clientSeed）などもこのオブジェクトで渡される
  [key: string]: unknown;
  playerIds?: string[];
  /** 革命ルールを有効にするか（デフォルト: false = 標準ルール） */
  kakumei?: boolean;
  /** 8切りルールを有効にするか（デフォルト: false = 標準ルール） */
  eightGiri?: boolean;
}

// --- ヘルパー関数群 ---

// カードの強さを数値化 (3=3, ..., 10=10, J=11, Q=12, K=13, A=14, 2=15, JR=16)
function getCardStrength(card: Card): number {
  if (card === "JR") return 16;
  const rank = card.charAt(0);
  if (rank === "A") return 14;
  if (rank === "K") return 13;
  if (rank === "Q") return 12;
  if (rank === "J") return 11;
  if (rank === "T") return 10;
  if (rank === "2") return 15;
  return parseInt(rank, 10);
}

// 出されたカードのセットを評価し、強さを返す（不正な出し方なら null）
// ※ここでの strength は「革命」を考慮しない素の強さ。比較時に applyRevolution() で反転させる。
function evaluatePlay(cards: Card[]): { size: number; strength: number } | null {
  if (cards.length === 0) return null;

  const strengths = cards.map(getCardStrength).sort((a, b) => a - b);

  // 1枚出し
  if (cards.length === 1) {
    return { size: 1, strength: strengths[0] };
  }

  // 複数枚出し（ペア、スリーカード等）。階段（シークエンス）は本実装では非対応とする。
  // ジョーカーをワイルドカードとして扱う判定
  const nonJokers = strengths.filter((s) => s !== 16);

  // ジョーカー以外がすべて同じランク（強さ）であれば有効
  const isSameRank = nonJokers.every((s) => s === nonJokers[0]);
  if (!isSameRank && nonJokers.length > 0) return null;

  // 強さは、ジョーカー以外のカードの強さとする（全てジョーカーなら16）
  const strength = nonJokers.length > 0 ? nonJokers[0] : 16;

  return { size: cards.length, strength };
}

// 革命中の強さ反転。ジョーカー（16）は反転の対象外とし、3〜2（3〜15）の範囲だけを反転する。
function applyRevolution(strength: number, revolution: boolean): number {
  if (!revolution || strength === 16) return strength;
  return 18 - strength;
}

// 革命の発動条件（4枚以上の同ランク出し）を満たすか
function triggersKakumei(cards: Card[]): boolean {
  return cards.length >= 4 && evaluatePlay(cards) !== null;
}

/**
 * 手札からカードを 1 枚ずつ（マルチセットとして）取り除く。手札に無い枚数を要求されたら undefined
 * （`hand.includes` で 1 枚あるかだけを見ると、同じカードを重複指定して実際の所持枚数を超えて出せてしまう。
 * mahjong の removeTiles と同じ方式）
 */
function removeCards(hand: Card[], cards: Card[]): Card[] | undefined {
  const rest = [...hand];
  for (const c of cards) {
    const index = rest.indexOf(c);
    if (index < 0) return undefined;
    rest.splice(index, 1);
  }
  return rest;
}

// ジョーカー2枚を含む54枚のデッキ（未シャッフル）
export function buildFullDeck(): Card[] {
  const suits = ["S", "H", "D", "C"];
  const ranks = ["3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A", "2"];
  const deck: Card[] = ["JR", "JR"];
  for (const s of suits) {
    for (const r of ranks) {
      deck.push(`${r}${s}`);
    }
  }
  return deck;
}

function createDeck(rng?: IGameRNG): Card[] {
  const deck = buildFullDeck();
  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = requireRng(rng).nextInt(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/**
 * 既にシャッフル済みのデッキを playerIds に均等に配り、強さ順にソートして Secret 化する。
 * getInitialState（直接 playerIds を渡す構築・テスト・gRPC RL 用）と、
 * reduce の START 処理（本番のソケットフロー: 全員着席後に配る）の両方から呼ばれる
 */
function dealHands(playerIds: string[], deck: Card[]): Record<string, Secret<Card[]>> {
  const rawHands: Record<string, Card[]> = {};
  playerIds.forEach((pId) => (rawHands[pId] = []));

  const remaining = [...deck];
  let i = 0;
  while (remaining.length > 0) {
    const targetPlayerId = playerIds[i % playerIds.length];
    if (rawHands[targetPlayerId]) {
      rawHands[targetPlayerId].push(remaining.pop()!);
    }
    i++;
  }

  const hands: Record<string, Secret<Card[]>> = {};
  Object.keys(rawHands).forEach((pId) => {
    rawHands[pId].sort((a, b) => getCardStrength(a) - getCardStrength(b));
    hands[pId] = createSecret(
      rawHands[pId],
      [pId],
      rawHands[pId].map(() => "?"),
    );
  });
  return hands;
}

// --- ルールセット本体 ---

export const DaifugoRuleset: GameRuleset<DaifugoState, DaifugoAction, DaifugoOptions> = {
  getInitialState: (options, rng?: IGameRNG): DaifugoState => {
    const opts = options || {};
    const playerIds = (opts.playerIds || []).filter((id): id is string => !!id);
    const deck = createDeck(rng);
    const hands = playerIds.length > 0 ? dealHands(playerIds, deck) : {};

    return {
      status: "WAITING",
      players:
        playerIds.length > 0
          ? playerIds.reduce((acc: Record<string, string>, p: string) => ({ ...acc, [p]: p }), {})
          : { 1: null, 2: null, 3: null, 4: null },
      activePlayers: playerIds.length > 0 ? [playerIds[0]] : [],
      playerIds,
      hands,
      tableCards: [],
      playedCards: [],
      lastPlayedPlayerId: null,
      passedPlayers: [],
      turnIndex: 0,
      ranks: [],
      kakumei: opts.kakumei === true,
      revolution: false,
      eightGiri: opts.eightGiri === true,
    };
  },

  // 1 度に出せるのは同位 4 枚 + ジョーカーまで。手札にあるか・役として成立するかは isValidAction
  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("PLAY"), cards: z.array(z.string().min(1).max(8)).min(1).max(8) }),
    z.object({ type: z.literal("PASS") }),
    z.object({ type: z.literal("START") }),
  ]),

  isValidAction: (state, action) => {
    if (action.type === "START") {
      // 本番のソケットフローでは playerIds が空のまま構築され、JOIN で着席が進む。
      // 全員着席してから（GameRegistry の minPlayers 分）START できる
      return (
        state.status === "WAITING" && Object.values(state.players || {}).filter(Boolean).length >= 2
      );
    }

    if (state.status !== "PLAYING") return false;
    const pId = action.playerId!;

    // 自分のターンか？
    if (!state.activePlayers?.includes(pId)) return false;

    if (action.type === "PASS") return true;

    if (action.type === "PLAY") {
      const playCards = action.cards || [];

      // そもそも手札にそのカードを（指定された枚数ぶん）持っているか？ 同じカードの重複指定は弾く
      const hand = state.hands[pId]?.value || [];
      if (removeCards(hand, playCards) === undefined) return false;

      const playEvaluation = evaluatePlay(playCards);
      if (!playEvaluation) return false;

      // 場にカードがない（親）場合は、有効な組み合わせなら何でも出せる
      if (state.tableCards.length === 0) return true;

      // 場にカードがある場合は、枚数が同じで、かつ「より強い」必要がある
      const tableEvaluation = evaluatePlay(state.tableCards)!;
      if (playEvaluation.size !== tableEvaluation.size) return false;

      // 革命中は 3〜2 の強弱が反転する（ジョーカーは常に最強のまま）
      const playStrength = applyRevolution(playEvaluation.strength, state.revolution);
      const tableStrength = applyRevolution(tableEvaluation.strength, state.revolution);
      if (playStrength <= tableStrength) return false;

      return true;
    }

    return false;
  },

  reduce: (state, action, rng?: IGameRNG) => {
    const newState = structuredClone(state); // イミュータブルな更新
    const pId = action.playerId!;

    if (action.type === "START") {
      // 本番のソケットフロー用: 全員着席してから（state.players）実際に配札する
      const playerIds = Object.values(newState.players || {}).filter(
        (p): p is string => typeof p === "string",
      );
      newState.playerIds = playerIds;
      newState.hands = dealHands(playerIds, createDeck(rng));
      newState.activePlayers = [playerIds[0]];
      newState.status = "PLAYING";
      return newState;
    }

    if (action.type === "PLAY") {
      const playCards = action.cards!;

      // 手札からカードを削除（枚数ぶんだけ。isValidAction で検証済みだが、直接 reduce を呼ぶ
      // テスト等のために手札に無ければ何もしない = 保守的に全カードを残す）
      const newHand =
        removeCards(newState.hands[pId].value, playCards) ?? newState.hands[pId].value;
      newState.hands[pId] = createSecret(
        newHand,
        [pId],
        newHand.map(() => "?"),
      );

      // 場を更新
      newState.tableCards = playCards;
      newState.playedCards.push(...playCards);
      newState.lastPlayedPlayerId = pId;

      // 誰かがカードを出したら、パス履歴はリセットされる（ローカルルールによっては維持する場合もあるが、今回はリセット）
      newState.passedPlayers = [];

      // あがり判定
      if (newState.hands[pId].value.length === 0) {
        newState.ranks.push(pId);
      }

      // 革命判定（4枚以上の同ランク出しで、以後の強弱が反転する）
      if (newState.kakumei && triggersKakumei(playCards)) {
        newState.revolution = !newState.revolution;
      }

      // 8切り判定（8を含む出し方をすると場が流れる）
      if (newState.eightGiri && playCards.some((c) => c !== "JR" && c.charAt(0) === "8")) {
        newState.tableCards = [];
        newState.lastPlayedPlayerId = null;
        newState.passedPlayers = [];

        // まだ上がっていなければ、場を流したまま自分の手番を継続する
        if (newState.hands[pId].value.length > 0) {
          newState.activePlayers = [pId];
          return newState;
        }
      }
    } else if (action.type === "PASS") {
      newState.passedPlayers.push(pId);
    }

    // --- 次のターンの決定ロジック ---
    let nextIndex = newState.turnIndex;
    let nextPlayerId = "";
    let isTrickCleared = false;

    // 次にカードを出せるプレイヤーを探す
    while (true) {
      nextIndex = (nextIndex + 1) % newState.playerIds.length;
      nextPlayerId = newState.playerIds[nextIndex];

      // すでにあがったプレイヤーはスキップ
      if (newState.ranks.includes(nextPlayerId)) continue;

      // 全員がパス（またはあがり）して、最後にカードを出した人にターンが戻ってきたら「場が流れる（クリア）」
      if (nextPlayerId === newState.lastPlayedPlayerId) {
        isTrickCleared = true;
        break;
      }

      // 最後にカードを出した人が「あがって」いて、他の全員がパスした場合、
      // 「あがった人の次の人」が親になる
      const activeRemaining = newState.playerIds.filter((id) => !newState.ranks.includes(id));
      if (newState.passedPlayers.length === activeRemaining.length) {
        isTrickCleared = true;
        break;
      }

      // まだパスしていないプレイヤーがいれば、その人が次の手番
      if (!newState.passedPlayers.includes(nextPlayerId)) {
        break;
      }
    }

    // 場が流れた場合の処理
    if (isTrickCleared) {
      newState.tableCards = [];
      newState.lastPlayedPlayerId = null;
      newState.passedPlayers = [];

      // もし流れた原因（最後にカードを出した人）がすでにあがっていた場合、
      // 次の生き残っているプレイヤーを親（次の手番）とする
      if (newState.ranks.includes(nextPlayerId)) {
        while (newState.ranks.includes(newState.playerIds[nextIndex])) {
          nextIndex = (nextIndex + 1) % newState.playerIds.length;
        }
      }
    }

    newState.turnIndex = nextIndex;
    newState.activePlayers = [newState.playerIds[newState.turnIndex]];

    return newState;
  },

  checkWinCondition: (state) => {
    // 全員あがって、残り1人になったらゲーム終了
    const remainingPlayers = state.playerIds.filter((id) => !state.ranks.includes(id));

    if (remainingPlayers.length <= 1) {
      // 最後に残った人を最下位としてランクに追加
      const finalRanks = [...state.ranks];
      if (remainingPlayers.length === 1) {
        finalRanks.push(remainingPlayers[0]);
      }
      const winnerId = finalRanks[0];
      return {
        isFinished: true,
        winnerIds: winnerId ? [winnerId] : [],
        message: `Game Finished! Winner: ${finalRanks[0]}, Loser: ${finalRanks[finalRanks.length - 1]}`,
      };
    }
    return { isFinished: false };
  },

  applyWinResult: (state, _winResult) => {
    const newState = structuredClone(state);
    newState.status = "FINISHED";
    newState.activePlayers = [];

    // 役名を付与（例: 大富豪, 富豪, 平民, 貧民, 大貧民）
    const roleNames: Record<number, string> = {
      0: "大富豪",
      1: "富豪",
    };
    const n = newState.playerIds.length;
    roleNames[n - 1] = "大貧民";
    if (n >= 3) roleNames[n - 2] = "貧民";

    const roleLines = newState.ranks.map((pid, i) => {
      const role = roleNames[i] ?? "平民";
      return `${i + 1}位 [${role}]: ${pid}`;
    });
    newState.message = `ゲーム終了！\n${roleLines.join("\n")}`;

    return newState;
  },

  // 拒否の理由: 出し方の問題だけを説明する（手番・着席はホストの共通の理由）
  explainInvalidAction: (state, action) => {
    if (state.status !== "PLAYING" || action.type !== "PLAY") return undefined;
    const pId = action.playerId;
    if (!pId || !state.activePlayers?.includes(pId)) return undefined;
    const cards = action.cards ?? [];
    if (removeCards(state.hands[pId]?.value ?? [], cards) === undefined) {
      return { code: "NOT_IN_HAND" };
    }
    const play = evaluatePlay(cards);
    if (!play) return { code: "MIXED_RANKS" };
    if (state.tableCards.length === 0) return undefined;
    const table = evaluatePlay(state.tableCards)!;
    if (play.size !== table.size) return { code: "WRONG_COUNT", params: { count: table.size } };
    const stronger =
      applyRevolution(play.strength, state.revolution) >
      applyRevolution(table.strength, state.revolution);
    return stronger ? undefined : { code: state.revolution ? "TOO_STRONG" : "TOO_WEAK" };
  },

  getLegalActions: (state: DaifugoState, playerId: string): DaifugoAction[] => {
    if (state.status !== "PLAYING") return [];
    if (!state.activePlayers || !state.activePlayers.includes(playerId)) return [];

    const actions: DaifugoAction[] = [];

    // パスは常に合法
    const passAction: DaifugoAction = { type: "PASS", playerId };
    if (DaifugoRuleset.isValidAction(state, passAction)) actions.push(passAction);

    const hand = state.hands[playerId]?.value;
    if (!hand) return actions;

    // 手牌をランクごとにグループ化して、同じ数のペアを生成（同じスート構成まで網羅すると膨大になるため簡易組み合わせ）
    const rankGroups: Record<string, Card[]> = {};
    const jokers: Card[] = [];
    for (const card of hand) {
      if (card === "JR") jokers.push(card);
      else {
        const r = card.charAt(0);
        if (!rankGroups[r]) rankGroups[r] = [];
        rankGroups[r].push(card);
      }
    }

    const testCombos: Card[][] = [];
    for (const group of Object.values(rankGroups)) {
      // ローカルルールを考慮せず、1~最大枚数までの部分配列をそのまま出す（マーク違いは基本的に強さに影響しない）
      for (let i = 1; i <= group.length; i++) {
        testCombos.push(group.slice(0, i));
      }
    }
    for (let i = 1; i <= jokers.length; i++) {
      testCombos.push(jokers.slice(0, i));
    }

    for (const combo of testCombos) {
      const action: DaifugoAction = { type: "PLAY", cards: combo, playerId };
      if (DaifugoRuleset.isValidAction(state, action)) {
        actions.push(action);
      }
    }

    return actions;
  },
};
