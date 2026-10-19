# せり取り（Bid & Pick）— ターン・フェーズのヘルパーで書く拡張機能のサンプル

公開版の SDK（`@takumi-mr/uge-sdk` 0.1.6 以降）とビルダー（`@takumi-mr/uge-extension-builder` の `uge-ext`）**だけ**で作った、Universal Game Engine のゲーム拡張機能です。
ルールは SDK の**ターン・フェーズのヘルパー `defineFlowRuleset`**（boardgame.io の turn / phases に相当）で書いています。手番の管理（`activePlayers`）・同時手番・フェーズの切り替えはヘルパーに任せ、ルールのファイルには「その手が合法か」と「手を指したら状態がどう変わるか」だけを書きます。
リポジトリのワークスペースには入っておらず、外部の作者と同じく GitHub Packages からパッケージをインストールして開発します。

## 遊び方

2 人が同じ手札（1〜N の数字札。N は部屋の設定で 3〜8、既定は 5）を持ち、N ラウンド遊びます。各ラウンドは 2 つのフェーズに分かれます。

1. **入札**: 賞品の札が 2 枚めくられます。2 人とも手札から 1 枚を選び、**伏せて同時に**出します。
2. **選択**: 大きい数字を出した人が賞品を 1 枚選び、残りの 1 枚は相手のものになります。同じ数字なら賞品は 2 枚とも捨て、選択は飛ばします。

出した札は戻りません。手札がなくなったとき、取った賞品の合計が多い人の勝ちです。投了はいつでもできます。

## ヘルパーのどの機能を使っているか（`src/rules.ts`）

| ヘルパーの機能                                  | このゲームでの使い方                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `phases`（`bid` → `pick` → `bid` …）            | 1 ラウンド = 入札フェーズ + 選択フェーズ                                                 |
| `turn: { active: "all" }`（同時手番）           | 入札は 2 人が同時に指す。出した人から手番を外し、2 人そろうと次へ進む                    |
| `phase.endIf` / `phase.onBegin` / `phase.onEnd` | 2 人とも出したら入札を終える / 入札が始まるときに賞品をめくる / 終わるときに札を開く     |
| `phase.next` を関数で                           | 同じ数字なら選択を飛ばして、次のラウンドの入札へ                                         |
| 自分で書く `TurnOrder`（`first` / `next`）      | 選択は入札に勝った人だけの手番。`next` が `undefined` を返すので、1 手でフェーズが終わる |
| `turn.maxMoves: 1`                              | 賞品を 1 枚選んだら手番を終える                                                          |
| `moves` の `anytime: true`                      | 投了は手番でなくてもできる（`enumerate` を書かないので AI は選ばない）                   |
| `enumerate`                                     | 合法手（AI・ヒント・盤面の「押せるか」）の候補。手番とフェーズはヘルパーが絞る           |
| `getTimeoutAction`                              | 時間切れのときに代わりに指す手: 入札ならいちばん小さい札、選択なら左の賞品               |

ヘルパーの外にある、エンジンの機能も使っています。

- **秘匿情報**: 伏せた札は `createSecret(card, [本人])` にしてあり、本人にだけ数字が届きます（相手と観戦者には `"?"`）。賞品の山の並び順は誰にも見せません。
- **アクションの配信**: 入札のアクションは `maskAction` で相手・観戦者に配りません。
- **乱数**: 賞品の山はエンジンが渡す乱数（`requireRng`）で切ります。

非同期対局（1 手 N 日）の部屋でもそのまま遊べます。部屋の持ち時間はエンジンが管理するので、ルールには何も書いていません。時間切れになると `getTimeoutAction` の手で進みます。

## 準備

GitHub Packages を読むトークン（`read:packages` 権限）を環境変数 `GITHUB_TOKEN` に入れます（`.npmrc` がそれを参照します）。

```bash
export GITHUB_TOKEN=$(gh auth token)   # gh を使っている場合
npm install
```

## コマンド

```bash
npm test            # ルールの単体テスト（vitest。ヘルパーで書いたルールセットも普通の GameRuleset なので、エンジンなしで呼べる）
npm run typecheck   # 型チェック（vue-tsc。Board.vue も含む）
npm run check       # uge-ext check: ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる
npm run build       # uge-ext build --pack: dist/ と example-ext-bid-and-pick-<version>.ugex を作る
```

できた `.ugex` を、ホストの管理者が管理画面（`/admin/extensions`）からアップロードすると、サーバーを再起動せずにゲーム一覧に「せり取り」が出ます。
ホストは信頼する鍵（`EXTENSION_TRUSTED_KEYS`）で署名した `.ugex` だけを入れるので、ホストの管理者に公開鍵を渡した鍵で署名します（`npx uge-ext keygen` で鍵を作り、`npx uge-ext build . --pack --sign-key <秘密鍵>`。[ビルダーの README](../../packages/extension-builder/README.npm.md) の「署名」）。

## 構成

| ファイル            | 内容                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`      | エントリ。`defineGameExtension` でルール・人数・作成時の設定（手札の枚数）・文言・ヘルプの章・盤面をまとめる。サーバーも読むので、トップレベルで Vue を import しない |
| `src/rules.ts`      | ルール（`BidAndPickRuleset`。`defineFlowRuleset` で書く）。今のフェーズはヘルパーが状態に持つ `state.flow.phase` で分かる                                             |
| `src/Board.vue`     | 盤面。出せる札・選べる賞品の判定は `useGameSession` の合法手（`can`）に任せ、ルールを書かない。自分の伏せた札は `revealed()` で読む                                   |
| `src/rules.test.ts` | ルールの単体テスト                                                                                                                                                    |
| `src/icon.svg`      | ゲーム一覧に出すアイコン                                                                                                                                              |

このプロジェクトは `npx @takumi-mr/uge-extension-builder init examples/bid-and-pick --name @example/ext-bid-and-pick --type bid_and_pick` で作った雛形を書き換えたものです（効果音の雛形は音源が要るので、テンソルアダプタは強化学習の対象にしないので外しています）。

## 更新するとき

- 拡張機能を更新してアップロードするたびに `package.json` の `version` を上げます（同じか古い版はアップロードできません）。
- 状態やアクションの形を変えたら、`src/index.ts` の `version`（ルールのバージョン）のメジャーを上げます。作成済みの部屋とリプレイは、ホストに残る古い版で動き続けます。

リポジトリの CI（`.github/workflows/examples.yml`）が、このサンプルを外部の作者と同じ手順（`npm ci` → `npm test` → `npm run typecheck` → `npm run check` → `npm run build`）で確かめます。サンプルを変える PR では lockfile のまま、SDK やビルダーを公開した後と毎日は、依存を範囲内の最新に上げてから確かめます。
