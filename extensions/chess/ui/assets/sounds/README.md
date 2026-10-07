# チェスの効果音

`extensions/chess/ui/sound/chess.ts`。開始・手番・勝敗の音はホストの共通音（`apps/frontend/public/sounds/common/`）が鳴らす。
**音源ファイルはリポジトリに含める。** 音源は ogg か mp3（同じ名前なら ogg を使う）。
素材は [Kenney](https://kenney.nl/)（CC0。クレジット不要・改変も配布も自由）のパックから選んで、名前を変えてそのまま置いている。

| ファイル      | キー      | 鳴るタイミング                   | 素材（Kenney のパック / ファイル）      |
| ------------- | --------- | -------------------------------- | --------------------------------------- |
| `move.ogg`    | `move`    | 駒を動かした                     | Impact Sounds / `impactWood_medium_000` |
| `capture.ogg` | `capture` | 駒を取った（アンパッサンを含む） | Impact Sounds / `impactWood_heavy_000`  |
