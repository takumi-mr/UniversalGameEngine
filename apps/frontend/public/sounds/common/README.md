# sounds/common/

全ゲーム共通の効果音（`src/sound/common.ts`）。ゲーム側が同じキーを定義すればそのゲームだけ差し替わる。
素材は [Kenney](https://kenney.nl/)（CC0。クレジット不要・改変も配布も自由）のパックから選んで、名前を変えてそのまま置いている。

| ファイル         | キー         | 鳴るタイミング                   | 素材（Kenney のパック / ファイル） |
| ---------------- | ------------ | -------------------------------- | ---------------------------------- |
| `game_start.ogg` | `game_start` | WAITING → PLAYING                | Music Jingles / `jingles_PIZZI10`  |
| `my_turn.ogg`    | `my_turn`    | 自分の手番が回ってきた           | Interface Sounds / `bong_001`      |
| `victory.ogg`    | `victory`    | 終局: 自分が勝者に含まれる       | Music Jingles / `jingles_PIZZI02`  |
| `defeat.ogg`     | `defeat`     | 終局: 勝者がいて自分は含まれない | Music Jingles / `jingles_PIZZI01`  |
| `draw.ogg`       | `draw`       | 終局: 勝者なし                   | Music Jingles / `jingles_PIZZI03`  |
| `game_end.ogg`   | `game_end`   | 終局: 観戦者・リプレイ視点       | Music Jingles / `jingles_PIZZI13`  |
