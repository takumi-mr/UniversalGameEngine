# リーチ麻雀の効果音・BGM

リーチ麻雀（`mahjong` / `mahjong_match` 共通。`extensions/mahjong/ui/sound/createMahjongSoundProfile.ts`）。
**音源ファイルはリポジトリに含める。** 音源は ogg か mp3（同じ名前なら ogg を使う）。下の名前でこのディレクトリに置くと拡張機能に同梱されて鳴る（置いていない音は鳴らない）。
素材は [Kenney](https://kenney.nl/)（CC0。クレジット不要・改変も配布も自由）のパックから選んで、名前を変えてそのまま置いている。発声（「ポン」「ロン」など）は入れず、牌の音と短いジングルにしている。

| ファイル       | キー       | 鳴るタイミング                   | 素材（Kenney のパック / ファイル）    |
| -------------- | ---------- | -------------------------------- | ------------------------------------- |
| `deal.ogg`     | `deal`     | 配牌（開始・次局）               | Casino Audio / `chips-handle-5`       |
| `discard.ogg`  | `discard`  | 打牌（立直宣言時は riichi の後） | Casino Audio / `chip-lay-1`           |
| `riichi.ogg`   | `riichi`   | 立直宣言                         | Interface Sounds / `confirmation_002` |
| `chi.ogg`      | `chi`      | チー                             | Casino Audio / `chips-handle-3`       |
| `pon.ogg`      | `pon`      | ポン                             | Casino Audio / `chips-collide-2`      |
| `kan.ogg`      | `kan`      | 槓（大明槓・暗槓・加槓）         | Casino Audio / `chips-stack-3`        |
| `tsumo.ogg`    | `tsumo`    | ツモ和了                         | Music Jingles / `jingles_PIZZI12`     |
| `ron.ogg`      | `ron`      | ロン和了                         | Music Jingles / `jingles_PIZZI15`     |
| `ryukyoku.ogg` | `ryukyoku` | 流局（荒牌・九種九牌など）       | Music Jingles / `jingles_PIZZI07`     |
| `bgm_main.ogg` | BGM `main` | 局の進行中（ループ）             | （未配置）                            |
