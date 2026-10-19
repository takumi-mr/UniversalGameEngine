// packages/sdk/react/index.ts
//
// React で盤面を書くための SDK（@engine/sdk/react。公開名 @takumi-mr/uge-sdk/react）。Vue 版（@engine/sdk/ui）と同じ道具を
// React のフックで提供する。中身はどちらも @engine/sdk/ui/session（UI フレームワークに依存しない）なので、挙動は同じ。
//
// 盤面のファイル（Board.tsx）で `export default defineReactBoard(Board)` し、エントリ（index.ts）では
// `ui.board: () => import("./Board.tsx")` と遅延ロードする（サーバーは React を持たないので、エントリのトップレベルで
// React や .tsx を import しない。ビルダーはサーバー向けのビルドで .tsx / .jsx を空にする）。
// react / react-dom はホストが渡す（バンドルに含めない。ホストと同じ実体を使う）。
// このファイルは JSX を使わない（SDK を JSX の設定なしでビルドできるように）。
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { createRoot } from "react-dom/client";
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";
import type { BoardI18n, GameBoard, GameBoardProps, GameHost } from "@engine/sdk/ui/board";
import {
  canAct,
  createSelectAndMove,
  isHintOf,
  legalActionsOf,
  outgoingAction,
  sessionOf,
  type MoveLike,
  type OutgoingAction,
  type SelectAndMoveMachine,
} from "@engine/sdk/ui/session";

export { revealed } from "@engine/sdk/ui/revealed";
export type { BoardI18n, GameBoardProps, GameHost, MoveLike, OutgoingAction };

/** React の盤面コンポーネントの props。GameBoardProps と、アクションを送る onAction */
export interface ReactBoardProps<
  S extends BaseGameState,
  A extends BaseGameAction,
> extends GameBoardProps<S> {
  /** アクションをサーバーへ送る（リプレイでは何もしない）。普通は useGameSession の send を使う */
  onAction: (action: A) => void;
}

interface BoardContextValue {
  host: GameHost;
  i18n?: BoardI18n;
}

const BoardContext = createContext<BoardContextValue | null>(null);

const useBoardContext = (hook: string): BoardContextValue => {
  const value = useContext(BoardContext);
  if (!value) throw new Error(`[${hook}] Use it inside a board made with defineReactBoard.`);
  return value;
};

/**
 * React の盤面コンポーネントを GameBoard にする。盤面のファイルで `export default defineReactBoard(Board)`。
 * mount でその要素に React の root を作り、props が変わるたびに描き直し、unmount で root を片付ける
 */
export function defineReactBoard<S extends BaseGameState, A extends BaseGameAction>(
  component: ComponentType<ReactBoardProps<S, A>>,
): GameBoard<S, A> {
  return {
    mount(el, ctx) {
      const root = createRoot(el);
      const context: BoardContextValue = { host: ctx.host, i18n: ctx.i18n };
      const render = (props: GameBoardProps<S>) =>
        root.render(
          createElement(
            BoardContext.Provider,
            { value: context },
            createElement(component, { ...props, onAction: ctx.send }),
          ),
        );
      render(ctx.props);
      return {
        update: render,
        unmount: () => root.unmount(),
      };
    },
  };
}

/** ホストのサービス（ローカルのエンジンなど）。盤面の中で呼ぶ */
export function useGameHost(): GameHost {
  return useBoardContext("useGameHost").host;
}

/** 盤面の文言。キーは Vue の盤面の `t` と同じ（`games.<type>.board.xxx`） */
export interface BoardTranslator {
  /** 今の言語（"ja" / "en" など） */
  locale: string;
  /**
   * 文言を引く。`{name}` を params で埋める。無いキー・読めない文言はキーをそのまま返す。
   * 書式は vue-i18n のメッセージ構文（`@` `{` `}` `|` を文字として出すには `{'@'}` などと書く。BoardI18n のコメント）
   */
  t: (key: string, params?: Record<string, string | number>) => string;
}

const noI18n = (key: string) => key;
const noSubscribe = () => () => {};

/**
 * ホストの文言（拡張機能の messages を含む）。言語が変わると描き直す。
 * 文言を渡さない古いホスト（SDK 0.1.15 より前）ではキーをそのまま返す
 */
export function useBoardI18n(): BoardTranslator {
  const { i18n } = useBoardContext("useBoardI18n");
  const subscribe = useCallback(
    (listener: () => void) => (i18n ? i18n.onChange(listener) : noSubscribe()),
    [i18n],
  );
  const locale = useSyncExternalStore(subscribe, () => i18n?.locale ?? "");
  // locale を依存に入れて、言語が変わったら別の関数にする（t を依存に持つ useMemo などが計算し直すように）
  const t = useMemo(
    () =>
      i18n
        ? (key: string, params?: Record<string, string | number>) => i18n.t(key, params)
        : noI18n,
    [i18n, locale],
  );
  return { locale, t };
}

/** 「自分は誰で、今なにができるか」（Vue 版の GameSession と同じ項目。値は描いた時点のもの） */
export interface GameSession<A extends BaseGameAction> {
  /** 自分が着席しているか（false なら観戦者）。state.players を持たないゲームでは常に true */
  isPlayer: boolean;
  /** state.status === "PLAYING" */
  isPlaying: boolean;
  /** 自分が今アクションを起こせる手番か（state.activePlayers 基準） */
  isMyTurn: boolean;
  /** state.players 上の自分のロール。未着席なら undefined */
  myRole: string | undefined;
  /** 今の自分の合法手。手番でなければ空（読んだときだけ getLegalActions を呼ぶ） */
  readonly legalActions: A[];
  /** 条件を満たす合法手があるか */
  can: (pred: (action: A) => boolean) => boolean;
  /** アクションを送る（playerId は付ける）。観戦者なら何もしない */
  send: (action: OutgoingAction<A>) => void;
  /** ホストが渡したおすすめの手（ヒント・ヘルプ） */
  hint: A | undefined;
  /** おすすめの手が条件を満たすか */
  isHint: (pred: (action: A) => boolean) => boolean;
}

/**
 * 盤面共通の「自分は誰で、今なにができるか」をまとめるフック（Vue 版の useGameSession と同じ）。
 * 合法手はルールセットの getLegalActions から取るので、盤面にルールを再実装せずに済む。
 *
 * @example
 * function Board(props: ReactBoardProps<MyState, MyAction>) {
 *   const { can, send } = useGameSession(props, MyRuleset);
 *   ...
 * }
 */
export function useGameSession<S extends BaseGameState, A extends BaseGameAction>(
  props: Pick<ReactBoardProps<S, A>, "state" | "myPlayerId" | "hint" | "onAction">,
  ruleset?: Pick<GameRuleset<S, A>, "getLegalActions">,
): GameSession<A> {
  const { state, myPlayerId, hint, onAction } = props;
  return useMemo(() => {
    const input = { state, myPlayerId, hint };
    const session = sessionOf<S, A>(input);
    // 合法手は読まれたときだけ計算する（盤面が読まなければ getLegalActions を呼ばない。Vue 版と同じ）
    let legal: A[] | undefined;
    const legalActions = () => (legal ??= legalActionsOf(input, session, ruleset));
    return {
      ...session,
      get legalActions() {
        return legalActions();
      },
      can: (pred) => canAct(legalActions(), pred),
      send: (action) => {
        const outgoing = outgoingAction(session, myPlayerId, action);
        if (outgoing) onAction(outgoing);
      },
      isHint: (pred) => isHintOf(session.hint, pred),
    };
  }, [state, myPlayerId, hint, onAction, ruleset]);
}

/** 「駒を選ぶ → 移動先 → 動かす」（Vue 版の SelectAndMove と同じ項目。値は描いた時点のもの） */
export interface SelectAndMove<A extends MoveLike> {
  /** 選択中の移動元。未選択なら null */
  selected: number | null;
  /** 同じ from/to に複数の合法手があるときの候補（null でなければ選ぶ画面を出す） */
  pending: A[] | null;
  isSelectable: (index: number) => boolean;
  isTarget: (index: number) => boolean;
  click: (index: number) => void;
  choose: (action: A) => void;
  cancel: () => void;
}

/**
 * 「駒を選ぶ → 移動先候補をハイライト → 移動先を選ぶ」のフック（Vue 版の useSelectAndMove と同じ）。
 * 合法手リストだけから判定するので、ゲーム固有のルールを盤面に書かなくてよい
 */
export function useSelectAndMove<A extends MoveLike>(
  legalActions: readonly A[],
  send: (action: A) => void,
): SelectAndMove<A> {
  // 状態機械は 1 つだけ作り、合法手と send は最新のものを読ませる
  const latest = useRef({ legalActions, send });
  latest.current = { legalActions, send };
  const [machine] = useState<SelectAndMoveMachine<A>>(() =>
    createSelectAndMove(
      () => latest.current.legalActions,
      (action) => latest.current.send(action),
    ),
  );
  const { selected, pending } = useSyncExternalStore(machine.subscribe, machine.getState);
  return {
    selected,
    pending,
    isSelectable: machine.isSelectable,
    isTarget: machine.isTarget,
    click: machine.click,
    choose: machine.choose,
    cancel: machine.cancel,
  };
}
