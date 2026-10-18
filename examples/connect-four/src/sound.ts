// 効果音。開始・自分の手番・勝敗の音はホストが共通で鳴らすので、ゲーム固有の音だけを書く。
// 音源は拡張機能に同梱する（`?url&no-inline` でビルダーが JS に埋め込まず、ファイルのまま出力する）。
// 素材は Kenney（CC0）。出典は assets/README.md。
import { defineSoundProfile } from "@takumi-mr/uge-sdk/ui";
import DROP_SOUND from "./assets/sounds/drop.ogg?url&no-inline";
import CONNECT_SOUND from "./assets/sounds/connect.ogg?url&no-inline";
import { fallMs } from "./fall";
import type { ConnectFourAction, ConnectFourState } from "./rules";

export default defineSoundProfile<ConnectFourState, ConnectFourAction>({
  se: {
    drop: { src: DROP_SOUND, cooldownMs: 50 },
    connect: { src: CONNECT_SOUND },
  },
  // 石が落ちた音は、3D の盤で石が着地する時間に合わせて遅らせる。並んだら着地の後に鳴らす
  onAction: (action, _prev, next) => {
    if (action.type !== "DROP" || !next.lastMove) return undefined;
    const landed = fallMs(next.lastMove.row);
    return next.winner
      ? [
          { key: "drop", delayMs: landed },
          { key: "connect", delayMs: landed + 150 },
        ]
      : { key: "drop", delayMs: landed };
  },
});
