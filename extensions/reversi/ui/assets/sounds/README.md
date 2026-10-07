# リバーシの効果音・BGM

リバーシ（`reversi` / `reversi_3d` 共通。`extensions/reversi/ui/sound/createReversiSoundProfile.ts`）。
**音源ファイルはリポジトリに含める。** 音源は ogg か mp3（同じ名前なら ogg を使う）。下の名前でこのディレクトリに置くと拡張機能に同梱されて鳴る（置いていない音は鳴らない）。
素材は [Kenney](https://kenney.nl/)（CC0。クレジット不要・改変も配布も自由）のパックから選んで、名前を変えてそのまま置いている。

| ファイル       | キー       | 鳴るタイミング                      | 素材（Kenney のパック / ファイル） |
| -------------- | ---------- | ----------------------------------- | ---------------------------------- |
| `place.ogg`    | `place`    | 石を置いた（自分・相手・AI すべて） | Casino Audio / `chip-lay-3`        |
| `flip.ogg`     | `flip`     | 石が裏返った（少し遅れて 1 回）     | Casino Audio / `chips-collide-1`   |
| `pass.ogg`     | `pass`     | 相手がパスして手番が戻ってきた      | Interface Sounds / `question_002`  |
| `bgm_main.ogg` | BGM `main` | 対局中（ループ）                    | （未配置）                         |
