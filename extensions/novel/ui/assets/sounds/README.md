# 回路のゆりかご の効果音・BGM

`novel`（`extensions/novel/sound.ts`）。
**音源ファイルはリポジトリに含める。** 音源は ogg か mp3（同じ名前なら ogg を使う）。下の名前でこのディレクトリに置くと拡張機能に同梱されて鳴る（置いていない音は鳴らない）。
素材は [Kenney](https://kenney.nl/)（CC0。クレジット不要・改変も配布も自由）のパックから選んで、名前を変えてそのまま置いている。合う素材が無いもの（ささやき・心停止音・BGM）はまだ置いていない。

| ファイル                | キー                    | 鳴るタイミング                                                                                                         | 素材（Kenney のパック / ファイル）     |
| ----------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `keystroke.ogg`         | `keystroke`             | 文章を送る・選択肢を選ぶ（シナリオに指定が無い）                                                                       | UI Audio / `click1`                    |
| `beep.ogg`              | `beep`                  | 波形・回路のミニゲームの操作                                                                                           | Digital Audio / `tone1`                |
| `chime.ogg`             | `chime`                 | ミニゲームの回答                                                                                                       | Interface Sounds / `confirmation_001`  |
| `alarm.ogg`             | `alarm`                 | シナリオの `se`                                                                                                        | Digital Audio / `twoTone2`             |
| `whisper.ogg`           | `whisper`               | シナリオの `se`                                                                                                        | （未配置）                             |
| `heartbeat.ogg`         | `heartbeat`             | シナリオの `se`（`heartbeat_fast`）                                                                                    | Impact Sounds / `impactSoft_heavy_001` |
| `glitch.ogg`            | `glitch`                | シナリオの `se`（`glitch_noise`）                                                                                      | Interface Sounds / `glitch_004`        |
| `electric.ogg`          | `electric`              | シナリオの `se`                                                                                                        | Sci-Fi Sounds / `forceField_000`       |
| `flatline.ogg`          | `flatline`              | シナリオの `se`                                                                                                        | （未配置）                             |
| `ambient_rain.ogg など` | BGM（シナリオの `bgm`） | `ambient_rain` `creeping_dread` `cyber_investigation` `pulse_panic` `melancholy_piano` `digital_singularity`（ループ） | （未配置）                             |
