// 効果音（任意）。開始・自分の手番・勝敗の音はホストが共通で鳴らすので、ゲーム固有の音だけを書く。
// 音源ファイルは拡張機能に同梱する（`import playUrl from "./assets/play.mp3?url&no-inline"` の URL を src に。
// `?url&no-inline` でビルダーが JS に埋め込まずファイルのまま出力する）。下の src は例で、ファイルが無ければ鳴らない。
import { defineSoundProfile } from "@engine/sdk/ui";
import type { ShedAction, ShedState } from "./rules";

export default defineSoundProfile<ShedState, ShedAction>({
  se: {
    play: { src: "/sounds/shed_template/play.mp3", cooldownMs: 50 },
    draw: { src: "/sounds/shed_template/draw.mp3", cooldownMs: 50 },
  },
  // サーバーが適用したアクション（自分・相手・AI）ごとに呼ばれる
  onAction: (action) =>
    action.type === "PLAY" ? "play" : action.type === "DRAW" ? "draw" : undefined,
});
