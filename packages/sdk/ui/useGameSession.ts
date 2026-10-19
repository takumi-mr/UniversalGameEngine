// packages/sdk/ui/useGameSession.ts
//
// Vue の盤面向け。中身は @engine/sdk/ui/session の sessionOf（React 版は @engine/sdk/react の useGameSession）
import { computed, type ComputedRef } from "vue";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";
import type { GameBoardProps } from "@engine/sdk/ui/GameUI";
import {
  canAct,
  isHintOf,
  legalActionsOf,
  outgoingAction,
  sessionOf,
  type OutgoingAction,
} from "@engine/sdk/ui/session";

export type { OutgoingAction };

/** useGameSession が読む props（GameBoardProps のうち state と myPlayerId） */
export type GameSessionProps<S extends BaseGameState> = Pick<
  GameBoardProps<S>,
  "state" | "myPlayerId"
> & { hint?: BaseGameAction };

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
  // 計算は sessionOf（フレームワークに依存しない）。ここは props の変化に追従させるだけ
  const session = computed(() => sessionOf<S, A>(props));
  // 合法手は読まれたときだけ計算する（盤面が読まなければ getLegalActions を呼ばない）
  const legalActions = computed(() => legalActionsOf(props, session.value, ruleset));
  const hint = computed(() => session.value.hint);

  const send = (action: OutgoingAction<A>) => {
    const outgoing = outgoingAction(session.value, props.myPlayerId, action);
    if (outgoing) emit("action", outgoing);
  };

  return {
    isPlayer: computed(() => session.value.isPlayer),
    isPlaying: computed(() => session.value.isPlaying),
    isMyTurn: computed(() => session.value.isMyTurn),
    myRole: computed(() => session.value.myRole),
    legalActions,
    can: (pred) => canAct(legalActions.value, pred),
    send,
    hint,
    isHint: (pred) => isHintOf(hint.value, pred),
  };
}
