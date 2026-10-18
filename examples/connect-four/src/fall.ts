// 石が落ちる時間。3D の盤（three/ConnectFour3D.ts）の落下の動きと、効果音（sound.ts）の着地の音を合わせるために共有する。
// 画面のコードだけが使う（Vue・three を import しないので、どちらからも読める）。

/** 石を出す高さ（いちばん上の行の中心から何マス上か） */
export const DROP_START_ABOVE = 1.6;

/** row（0 = いちばん上）まで落ちるのにかかる時間（ms）。自由落下と同じく距離の平方根に比例させる */
export const fallMs = (row: number) => Math.round(150 * Math.sqrt(row + DROP_START_ABOVE));
