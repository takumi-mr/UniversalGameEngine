# 回路のゆりかご の効果音・BGM

`novel`（`extensions/novel/sound.ts`）。
**音源ファイルはリポジトリに含めていない。** 下の名前の mp3 をこのディレクトリに置くと拡張機能に同梱されて鳴る（置いていない音は鳴らない）。

| ファイル                | キー                    | 鳴るタイミング                                                                                                         |
| ----------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `keystroke.mp3`         | `keystroke`             | 文章を送る・選択肢を選ぶ（シナリオに指定が無い）                                                                       |
| `beep.mp3`              | `beep`                  | 波形・回路のミニゲームの操作                                                                                           |
| `chime.mp3`             | `chime`                 | ミニゲームの回答                                                                                                       |
| `alarm.mp3`             | `alarm`                 | シナリオの `se`                                                                                                        |
| `whisper.mp3`           | `whisper`               | シナリオの `se`                                                                                                        |
| `heartbeat.mp3`         | `heartbeat`             | シナリオの `se`（`heartbeat_fast`）                                                                                    |
| `glitch.mp3`            | `glitch`                | シナリオの `se`（`glitch_noise`）                                                                                      |
| `electric.mp3`          | `electric`              | シナリオの `se`                                                                                                        |
| `flatline.mp3`          | `flatline`              | シナリオの `se`                                                                                                        |
| `ambient_rain.mp3` など | BGM（シナリオの `bgm`） | `ambient_rain` `creeping_dread` `cyber_investigation` `pulse_panic` `melancholy_piano` `digital_singularity`（ループ） |
