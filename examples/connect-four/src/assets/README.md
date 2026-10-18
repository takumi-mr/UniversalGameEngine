# 四目並べの素材（3D モデル・効果音）

拡張機能に同梱する素材です。コードからは `?url&no-inline` を付けて import し（`import url from "./assets/models/board.glb?url&no-inline"`）、
ビルダーが JS に埋め込まずにファイルのまま `dist/assets/` に出力します。

## 3D モデル（`models/`）

Blender（5.0）で作ったモデルです。作り方は [`models-src/build_models.py`](../../models-src/build_models.py) にあり、
`blender -b --factory-startup -P models-src/build_models.py` で作り直せます。このサンプルと同じライセンスです。

| ファイル    | 中身                                                                                       | 使う所                                       |
| ----------- | ------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `board.glb` | 盤（7 × 6 の穴の開いた板・左右の柱・足）。マスの間隔 1、盤の中心が原点、足の底が y = -4.15 | `src/three/ConnectFour3D.ts`                 |
| `disc.glb`  | 石（直径 0.8・厚さ 0.26・両面に溝）。白で書き出し、色は画面で席ごとに付ける                | `src/three/ConnectFour3D.ts`（形だけを使う） |

## 効果音（`sounds/`）

素材は [Kenney](https://kenney.nl/)（CC0。クレジット不要・改変も配布も自由）のパックから選んで、名前を変えてそのまま置いています。

| ファイル      | キー      | 鳴るタイミング                         | 素材（Kenney のパック / ファイル）          |
| ------------- | --------- | -------------------------------------- | ------------------------------------------- |
| `drop.ogg`    | `drop`    | 石が着地した（落ちる時間だけ遅らせる） | Impact Sounds / `impactPlate_light_002.ogg` |
| `connect.ogg` | `connect` | 並んだ（着地の少し後）                 | Interface Sounds / `confirmation_002.ogg`   |

開始・自分の手番・勝敗の音はホストが共通で鳴らすので、ここには置きません。
