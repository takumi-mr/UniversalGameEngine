// 効果音（任意）。開始・自分の手番・勝敗の音はホストが共通で鳴らすので、ゲーム固有の音だけを書く。
// 音源ファイルは拡張機能に同梱する（`import revealUrl from "./assets/reveal.mp3?url&no-inline"` の URL を src に。
// `?url&no-inline` でビルダーが JS に埋め込まずファイルのまま出力する）。下の src は例で、ファイルが無ければ鳴らない。
import { defineSoundProfile } from "@engine/sdk/ui";
import type { UniqueAction, UniqueState } from "./rules";

export default defineSoundProfile<UniqueState, UniqueAction>({
  se: {
    pick: { src: "/sounds/unique_template/pick.mp3", cooldownMs: 50 },
    reveal: { src: "/sounds/unique_template/reveal.mp3" },
  },
  // 他の人の PICK は配られない（maskAction）ので、伏せた音は自分の手でだけ鳴る。
  // 開いたこと（ラウンドが進んだ）は状態の変化で分かるので、そちらで鳴らす
  onAction: (action) => (action.type === "PICK" ? "pick" : undefined),
  onStateChange: (prev, next) => (next.round > prev.round ? "reveal" : undefined),
});
