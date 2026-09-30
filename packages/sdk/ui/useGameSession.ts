// packages/sdk/ui/useGameSession.ts
import { computed, type ComputedRef } from "vue";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";
import type { GameBoardProps } from "@engine/sdk/ui/GameUI";

/** useGameSession が読む props（GameBoardProps のうち state と myPlayerId） */
export type GameSessionProps<S extends BaseGameState> = Pick<
  GameBoardProps<S>,
  "state" | "myPlayerId"
> & { hint?: BaseGameAction };

/**
 * playerId は send が付与するので、呼び出し側は省略できる。
 * union 型のアクションでも各メンバーごとに Omit するため、判別子（type）は保たれる。
 */
export type OutgoingAction<A> = A extends unknown
  ? Omit<A, "playerId"> & { playerId?: string }
  : never;

export interface GameSession<A extends BaseGameAction> {
  /**
   * 自分が着席しているか（false なら観戦者）。
   * state.players を持たないゲーム（着席の概念がない 1 人用パズルなど）では常に true。
   */
  isPlayer: ComputedRef<boolean>;
  /** state.status === "PLAYING" */
  isPlaying: ComputedRef<boolean>;
  /** 自分が今アクションを起こせる手番か（state.activePlayers 基準） */
  isMyTurn: ComputedRef<boolean>;
  /** state.players 上の自分のロール（"1" / "-1" / "N" など）。未着席なら undefined */
  myRole: ComputedRef<string | undefined>;
  /** 今の自分の合法手。手番でなければ空 */
  legalActions: ComputedRef<A[]>;
  /** 条件を満たす合法手があるか。「このマスは押せるか」のような UI 判定に使う */
  can: (pred: (action: A) => boolean) => boolean;
  /**
   * アクションを送る。観戦者なら何もしない（各コンポーネントに散らばっていた観戦者ガード）。
   * 合法性の検証はサーバーが行うので、ここでは手番チェックまではしない
   * （麻雀の割り込みやリアルタイム系のように、手番概念に乗らないアクションもあるため）。
   */
  send: (action: OutgoingAction<A>) => void;
  /** ホストが渡したおすすめの手（props.hint。ヒント・ヘルプ）。無ければ undefined */
  hint: ComputedRef<A | undefined>;
  /** おすすめの手が条件を満たすか。「このマスを光らせるか」の判定に使う */
  isHint: (pred: (action: A) => boolean) => boolean;
}

/**
 * 盤面コンポーネント共通の「自分は誰で、今なにができるか」をまとめる composable。
 *
 * 合法手はルールセットの getLegalActions から取るので、コンポーネント側でルールを
 * 再実装せずに済む（例: `can((a) => a.type === "PLACE" && a.index === i)`）。
 *
 * ruleset は legalActions / can を使わないゲーム（合法手を列挙しないサンドボックス系など）では省略できる。
 *
 * @example
 * const props = defineProps<{ state: TicTacToeState; myPlayerId?: string }>();
 * const emit = defineEmits<{ (e: "action", action: TicTacToeAction): void }>();
 * const { can, send } = useGameSession(props, emit, TicTacToeRuleset);
 */
export function useGameSession<S extends BaseGameState, A extends BaseGameAction>(
  props: GameSessionProps<S>,
  emit: (e: "action", action: A) => void,
  ruleset?: Pick<GameRuleset<S, A>, "getLegalActions">,
): GameSession<A> {
  const myId = () => props.myPlayerId ?? "";

  const myRole = computed(() => {
    const players = props.state.players;
    if (!players || !props.myPlayerId) return undefined;
    return Object.entries(players).find(([, id]) => id === props.myPlayerId)?.[0];
  });
  // players を持たないゲームは着席の概念がない（エンジンの JOIN も対象外）ので誰でも操作できる
  const isPlayer = computed(() => !props.state.players || myRole.value !== undefined);
  const isPlaying = computed(() => props.state.status === "PLAYING");
  const isMyTurn = computed(
    () => isPlaying.value && isPlayer.value && !!props.state.activePlayers?.includes(myId()),
  );
  const legalActions = computed<A[]>(() =>
    isMyTurn.value && ruleset ? ruleset.getLegalActions(props.state, myId()) : [],
  );

  const can = (pred: (action: A) => boolean) => legalActions.value.some(pred);

  const send = (action: OutgoingAction<A>) => {
    if (!isPlayer.value) return;
    // OutgoingAction<A> + playerId は A と同じ形だが、条件型なので TS には直接推論できない
    emit("action", { ...action, playerId: myId() } as unknown as A);
  };

  // props.hint は型を消して届く（盤面の Action 型かどうかはホストが保証する: ヒントはこのゲームのルールセットの合法手）
  const hint = computed(() => props.hint as A | undefined);
  const isHint = (pred: (action: A) => boolean) => !!hint.value && pred(hint.value);

  return { isPlayer, isPlaying, isMyTurn, myRole, legalActions, can, send, hint, isHint };
}
