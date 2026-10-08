# 四目並べ（Connect Four）— SDK とビルダーで作る拡張機能のサンプル

公開版の SDK（`@takumi-mr/uge-sdk`）とビルダー（`@takumi-mr/uge-extension-builder` の `uge-ext`）**だけ**で作った、Universal Game Engine のゲーム拡張機能です。
リポジトリのワークスペースには入っておらず、外部の作者と同じく GitHub Packages からパッケージをインストールして開発します。

- 7 × 6 の盤に交互に石を落とし、縦・横・斜めに 4 つ並べた人の勝ち（盤が埋まれば引き分け、投了あり）
- ルール（`GameRuleset` と zod の `actionSchema`）、Vue の盤面（落下のアニメーション・置ける列と勝ち筋の強調）、ホストの i18n による日英の文言、
  強化学習・外部ボット用のテンソルアダプタ（観測 42 要素・行動 7 通り）を含みます。探索 AI（Minimax / MCTS）とはそのまま対局できます。

## 準備

GitHub Packages を読むトークン（`read:packages` 権限）を環境変数 `GITHUB_TOKEN` に入れます（`.npmrc` がそれを参照します）。

```bash
export GITHUB_TOKEN=$(gh auth token)   # gh を使っている場合
npm install
```

## コマンド

```bash
npm test            # ルールの単体テスト（vitest。ルールセットは純粋関数なのでエンジンなしで呼べる）
npm run typecheck   # 型チェック（vue-tsc。Board.vue も含む）
npm run check       # uge-ext check: ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる
npm run build       # uge-ext build --pack: dist/ と example-ext-connect-four-<version>.ugex を作る
```

できた `.ugex` を、ホストの管理者が管理画面（`/admin/extensions`）からアップロードすると、サーバーを再起動せずにゲーム一覧に「四目並べ」が出ます。

## 構成

| ファイル               | 内容                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/index.ts`         | エントリ。`defineGameExtension` でルール・人数・文言・盤面（`vueBoard(() => import("./Board.vue"))`）・テンソルアダプタをまとめる。サーバーも読むので、トップレベルで Vue を import しない |
| `src/rules.ts`         | ルール（`ConnectFourRuleset`）。状態は盤（`board[row][col]`）・手番・直前の手・勝ち筋。合法手は置ける列                                                                                    |
| `src/Board.vue`        | 盤面。置けるかの判定は `useGameSession` の合法手（`can`）に任せ、ルールを書かない。文言は `t("games.connect_four.board.*")`                                                                |
| `src/tensorAdapter.ts` | 強化学習・外部ボット用の変換（自分の石 1 / 相手の石 -1 / 空き 0、actionId = 列）                                                                                                           |
| `src/rules.test.ts`    | ルールの単体テスト                                                                                                                                                                         |

このプロジェクトは `npx @takumi-mr/uge-extension-builder init examples/connect-four --name @example/ext-connect-four --type connect_four` で作った雛形を書き換えたものです（効果音の雛形は、ホストに音源が要るので外しています）。

## 更新するとき

- 拡張機能を更新してアップロードするたびに `package.json` の `version` を上げます（同じか古い版はアップロードできません）。
- 状態やアクションの形を変えたら、`src/index.ts` の `version`（ルールのバージョン）のメジャーを上げます。作成済みの部屋とリプレイは、ホストに残る古い版で動き続けます。

リポジトリの CI（`.github/workflows/examples.yml`）が、このサンプルを外部の作者と同じ手順（`npm ci` → `npm test` → `npm run typecheck` → `npm run check` → `npm run build`）で確かめます。サンプルを変える PR では lockfile のまま、SDK やビルダーを公開した後と毎日は、依存を範囲内の最新に上げてから確かめます。
