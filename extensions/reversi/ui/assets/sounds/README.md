# リバーシの効果音・BGM

リバーシ（`reversi` / `reversi_3d` 共通。`extensions/reversi/ui/sound/createReversiSoundProfile.ts`）。
**音源ファイルはリポジトリに含めていない。** 下の名前の mp3 をこのディレクトリに置くと拡張機能に同梱されて鳴る（置いていない音は鳴らない）。

| ファイル       | キー       | 鳴るタイミング                      |
| -------------- | ---------- | ----------------------------------- |
| `place.mp3`    | `place`    | 石を置いた（自分・相手・AI すべて） |
| `flip.mp3`     | `flip`     | 石が裏返った（少し遅れて 1 回）     |
| `pass.mp3`     | `pass`     | 相手がパスして手番が戻ってきた      |
| `bgm_main.mp3` | BGM `main` | 対局中（ループ）                    |
