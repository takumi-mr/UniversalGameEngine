// packages/sdk/vue/useSelectAndMove.ts
//
// Vue の盤面向け。中身は @engine/sdk/ui/session の createSelectAndMove（React 版は @engine/sdk/react の useSelectAndMove）
import { ref, type ComputedRef, type Ref } from "vue";
import { createSelectAndMove, type MoveLike } from "@engine/sdk/ui/session";

export type { MoveLike };

export interface SelectAndMove<A extends MoveLike> {
  /** 選択中の移動元。未選択なら null */
  selected: Ref<number | null>;
  /**
   * 同じ from/to に複数の合法手がある（チェスの昇格、将棋の成りなど）ときの候補。
   * null でなければ UI は選択ダイアログを出し、choose / cancel で確定する。
   */
  pending: Ref<A[] | null>;
  /** そのマスを移動元として選べるか（= そこから始まる合法手がある） */
  isSelectable: (index: number) => boolean;
  /** 選択中の駒の移動先候補か */
  isTarget: (index: number) => boolean;
  /** マスクリック。選択 / 解除 / 送信 / バリアント選択待ち を状態に応じて行う */
  click: (index: number) => void;
  /** pending の中から 1 つ選んで送信 */
  choose: (action: A) => void;
  /** 選択状態を全て解除 */
  cancel: () => void;
}

/**
 * 「駒を選ぶ → 移動先候補をハイライト → 移動先を選ぶ」の状態機械。
 * 合法手リストだけから判定するので、ゲーム固有のルール（自分の駒か、動ける駒か）を
 * コンポーネントに書かなくてよい。
 */
export function useSelectAndMove<A extends MoveLike>(
  legalActions: ComputedRef<A[]> | Ref<A[]>,
  send: (action: A) => void,
): SelectAndMove<A> {
  const selected = ref<number | null>(null);
  const pending = ref<A[] | null>(null) as Ref<A[] | null>;
  // 状態は ref に置く（テンプレートから isTarget などを呼んでも描き直しが効き、selected を外から書き換えてもよい）
  const machine = createSelectAndMove(() => legalActions.value, send, {
    get: () => ({ selected: selected.value, pending: pending.value }),
    set: (next) => {
      selected.value = next.selected;
      pending.value = next.pending;
    },
  });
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
