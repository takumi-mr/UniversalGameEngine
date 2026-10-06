# リーチ麻雀の効果音・BGM

リーチ麻雀（`mahjong` / `mahjong_match` 共通。`extensions/mahjong/ui/sound/createMahjongSoundProfile.ts`）。
**音源ファイルはリポジトリに含めていない。** 下の名前の mp3 をこのディレクトリに置くと拡張機能に同梱されて鳴る（置いていない音は鳴らない）。

| ファイル       | キー       | 鳴るタイミング                   |
| -------------- | ---------- | -------------------------------- |
| `deal.mp3`     | `deal`     | 配牌（開始・次局）               |
| `discard.mp3`  | `discard`  | 打牌（立直宣言時は riichi の後） |
| `riichi.mp3`   | `riichi`   | 立直宣言                         |
| `chi.mp3`      | `chi`      | チー                             |
| `pon.mp3`      | `pon`      | ポン                             |
| `kan.mp3`      | `kan`      | 槓（大明槓・暗槓・加槓）         |
| `tsumo.mp3`    | `tsumo`    | ツモ和了                         |
| `ron.mp3`      | `ron`      | ロン和了                         |
| `ryukyoku.mp3` | `ryukyoku` | 流局（荒牌・九種九牌など）       |
| `bgm_main.mp3` | BGM `main` | 局の進行中（ループ）             |
