// 効果音（任意）。開始・自分の手番・勝敗の音はホストが共通で鳴らすので、ゲーム固有の音だけを書く。
// 音源ファイルは拡張機能に同梱するか、ホストの静的ファイル置き場（例 `/sounds/<type>/`）に置く。
import { defineSoundProfile } from "@engine/sdk/ui";
import type { NimAction, NimState } from "./rules";

export default defineSoundProfile<NimState, NimAction>({
  se: {
    take: { src: "/sounds/nim_template/take.mp3", cooldownMs: 50 },
  },
  // サーバーが適用したアクション（自分・相手・AI）ごとに呼ばれる
  onAction: (action) => (action.type === "TAKE" ? "take" : undefined),
});
