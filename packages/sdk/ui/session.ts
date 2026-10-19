// packages/sdk/ui/session.ts
//
// 盤面が使う「自分は誰で、今なにができるか」と「駒を選んで動かす」のロジック。UI フレームワークに依存しない。
// Vue の useGameSession / useSelectAndMove（@engine/sdk/ui）と React の同名のフック（@engine/sdk/react）は、
// どちらもこれを包んだもの。フレームワークを使わない盤面（Canvas・Three.js）もこれを直接使える。
// このファイルは Vue も React も import しない。
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";

/**
 * playerId は send が付与するので、呼び出し側は省略できる。
 * union 型のアクションでも各メンバーごとに Omit するため、判別子（type）は保たれる。
 */
export type OutgoingAction<A> = A extends unknown
  ? Omit<A, "playerId"> & { playerId?: string }
  : never;

/** sessionOf が読む props（GameBoardProps のうち state・myPlayerId・hint） */
export interface SessionInput<S extends BaseGameState> {
  state: S;
  myPlayerId?: string;
  hint?: BaseGameAction;
}

/** ある時点の「自分は誰で、今なにができるか」（合法手は legalActionsOf で別に計算する） */
export interface SessionSnapshot<A extends BaseGameAction> {
  /**
   * 自分が着席しているか（false なら観戦者）。
   * state.players を持たないゲーム（着席の概念がない 1 人用パズルなど）では常に true。
   */
  isPlayer: boolean;
  /** state.status === "PLAYING" */
  isPlaying: boolean;
  /** 自分が今アクションを起こせる手番か（state.activePlayers 基準） */
  isMyTurn: boolean;
  /** state.players 上の自分のロール（"1" / "-1" / "N" など）。未着席なら undefined */
  myRole: string | undefined;
  /** ホストが渡したおすすめの手（props.hint。ヒント・ヘルプ）。無ければ undefined */
  hint: A | undefined;
}

/**
 * props から「自分は誰で、今なにができるか」を計算する（純粋な関数）。
 * 合法手はここでは計算しない（盤面が合法手を読まないなら getLegalActions を呼ばない。
 * マスクされた状態で getLegalActions が動かないゲームもあるため）。合法手は legalActionsOf
 */
export function sessionOf<S extends BaseGameState, A extends BaseGameAction>(
  input: SessionInput<S>,
): SessionSnapshot<A> {
  const { state, myPlayerId } = input;
  const players = state.players;
  const myRole =
    players && myPlayerId
      ? Object.entries(players).find(([, id]) => id === myPlayerId)?.[0]
      : undefined;
  // players を持たないゲームは着席の概念がない（エンジンの JOIN も対象外）ので誰でも操作できる
  const isPlayer = !players || myRole !== undefined;
  const isPlaying = state.status === "PLAYING";
  const isMyTurn = isPlaying && isPlayer && !!state.activePlayers?.includes(myPlayerId ?? "");
  // props.hint は型を消して届く（盤面の Action 型かどうかはホストが保証する: ヒントはこのゲームのルールセットの合法手）
  const hint = input.hint as A | undefined;
  return { isPlayer, isPlaying, isMyTurn, myRole, hint };
}

/**
 * 今の自分の合法手（手番でなければ空）。ルールセットの getLegalActions から取るので、盤面にルールを再実装せずに済む。
 * ruleset は合法手を使わないゲーム（合法手を列挙しないサンドボックス系など）では省略できる（常に空）
 */
export function legalActionsOf<S extends BaseGameState, A extends BaseGameAction>(
  input: SessionInput<S>,
  session: Pick<SessionSnapshot<A>, "isMyTurn">,
  ruleset?: Pick<GameRuleset<S, A>, "getLegalActions">,
): A[] {
  return session.isMyTurn && ruleset
    ? ruleset.getLegalActions(input.state, input.myPlayerId ?? "")
    : [];
}

/** 条件を満たす合法手があるか。「このマスは押せるか」のような UI 判定に使う */
export const canAct = <A>(legalActions: readonly A[], pred: (action: A) => boolean): boolean =>
  legalActions.some(pred);

/** おすすめの手が条件を満たすか。「このマスを光らせるか」の判定に使う */
export const isHintOf = <A>(hint: A | undefined, pred: (action: A) => boolean): boolean =>
  hint !== undefined && pred(hint);

/**
 * 送るアクションを作る。観戦者なら undefined（送らない。各盤面に散らばっていた観戦者ガード）。
 * 合法性の検証はサーバーが行うので、ここでは手番チェックまではしない
 * （麻雀の割り込みやリアルタイム系のように、手番概念に乗らないアクションもあるため）
 */
export function outgoingAction<A extends BaseGameAction>(
  session: Pick<SessionSnapshot<A>, "isPlayer">,
  myPlayerId: string | undefined,
  action: OutgoingAction<A>,
): A | undefined {
  if (!session.isPlayer) return undefined;
  // OutgoingAction<A> + playerId は A と同じ形だが、条件型なので TS には直接推論できない
  return { ...action, playerId: myPlayerId ?? "" } as unknown as A;
}

/**
 * from → to の 2 クリックで表せるアクション（チェス・将棋の MOVE など）。
 * RESIGN のように from/to を持たないアクションが同じ union に入っていてもよい（無視される）。
 */
export interface MoveLike {
  from?: number;
  to?: number;
}

/** 選んで動かす状態機械の状態 */
export interface SelectAndMoveState<A> {
  /** 選択中の移動元。未選択なら null */
  selected: number | null;
  /**
   * 同じ from/to に複数の合法手がある（チェスの昇格、将棋の成りなど）ときの候補。
   * null でなければ UI は選択ダイアログを出し、choose / cancel で確定する。
   */
  pending: A[] | null;
}

/** 選んで動かす状態機械（UI フレームワークに依存しない。状態が変わると subscribe の関数を呼ぶ） */
export interface SelectAndMoveMachine<A extends MoveLike> {
  /** 今の状態（変わるたびに新しいオブジェクトになる。store を渡したときは store.get() の値） */
  getState(): SelectAndMoveState<A>;
  /** 状態機械が状態を変えたら呼ぶ（store を外から書き換えたときは呼ばない）。返した関数で解除する */
  subscribe(listener: () => void): () => void;
  /** そのマスを移動元として選べるか（= そこから始まる合法手がある） */
  isSelectable(index: number): boolean;
  /** 選択中の駒の移動先候補か */
  isTarget(index: number): boolean;
  /** マスクリック。選択 / 解除 / 送信 / バリアント選択待ち を状態に応じて行う */
  click(index: number): void;
  /** pending の中から 1 つ選んで送信 */
  choose(action: A): void;
  /** 選択状態を全て解除 */
  cancel(): void;
}

/**
 * 状態の置き場所。既定は状態機械の中に持つ。フレームワークの状態（Vue の ref など）に置くと、
 * 読むたびにフレームワークが依存を追える（テンプレートから isTarget を呼んでも描き直しが効く）
 */
export interface SelectAndMoveStore<A> {
  get(): SelectAndMoveState<A>;
  set(next: SelectAndMoveState<A>): void;
}

/**
 * 「駒を選ぶ → 移動先候補をハイライト → 移動先を選ぶ」の状態機械を作る。
 * 合法手リストだけから判定するので、ゲーム固有のルール（自分の駒か、動ける駒か）を盤面に書かなくてよい。
 * legalActions は呼ぶたびに今の合法手を返す関数（props が変わっても作り直さなくてよいように）
 */
export function createSelectAndMove<A extends MoveLike>(
  legalActions: () => readonly A[],
  send: (action: A) => void,
  store?: SelectAndMoveStore<A>,
): SelectAndMoveMachine<A> {
  let own: SelectAndMoveState<A> = { selected: null, pending: null };
  const read = store ? () => store.get() : () => own;
  const write = store
    ? (next: SelectAndMoveState<A>) => store.set(next)
    : (next: SelectAndMoveState<A>) => (own = next);
  const listeners = new Set<() => void>();

  const set = (next: SelectAndMoveState<A>) => {
    const current = read();
    if (next.selected === current.selected && next.pending === current.pending) return;
    write(next);
    for (const listener of [...listeners]) listener();
  };

  const movesFrom = (from: number | null) =>
    from === null ? [] : legalActions().filter((a) => a.from === from);
  const isSelectable = (index: number) => legalActions().some((a) => a.from === index);
  const isTarget = (index: number) => movesFrom(read().selected).some((a) => a.to === index);
  const cancel = () => set({ selected: null, pending: null });

  const click = (index: number) => {
    if (read().pending) return; // バリアント選択中はダイアログ側で確定させる
    const { selected } = read();
    if (selected === null) {
      if (isSelectable(index)) set({ selected: index, pending: null });
      return;
    }
    if (selected === index) {
      set({ selected: null, pending: null });
      return;
    }
    const moves = movesFrom(selected).filter((a) => a.to === index);
    if (moves.length === 1) {
      send(moves[0]!);
      set({ selected: null, pending: null });
      return;
    }
    if (moves.length > 1) {
      set({ selected, pending: moves });
      return;
    }
    // 移動先でなければ、別の駒への選択切り替え、または解除
    set({ selected: isSelectable(index) ? index : null, pending: null });
  };

  const choose = (action: A) => {
    send(action);
    cancel();
  };

  return {
    getState: read,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isSelectable,
    isTarget,
    click,
    choose,
    cancel,
  };
}
