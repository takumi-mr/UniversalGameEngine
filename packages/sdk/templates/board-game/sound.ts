// 効果音（任意）。開始・自分の手番・勝敗の音はホストが共通で鳴らすので、ゲーム固有の音だけを書く。
// 音源ファイルは拡張機能に同梱する（`import moveUrl from "./assets/move.mp3?url&no-inline"` の URL を src に。
// `?url&no-inline` でビルダーが JS に埋め込まずファイルのまま出力する）。下の src は例で、ファイルが無ければ鳴らない。
import { defineSoundProfile } from "@engine/sdk/ui";
import type { BreakthroughAction, BreakthroughState } from "./rules";

export default defineSoundProfile<BreakthroughState, BreakthroughAction>({
  se: {
    move: { src: "/sounds/breakthrough_template/move.mp3", cooldownMs: 50 },
    capture: { src: "/sounds/breakthrough_template/capture.mp3", cooldownMs: 50 },
  },
  // サーバーが適用したアクションごとに、適用する前と後の状態と一緒に呼ばれる（取ったかは後の状態の lastMove で分かる）
  onAction: (action, _prev, next) =>
    action.type === "MOVE" ? (next.lastMove?.captured ? "capture" : "move") : undefined,
});
