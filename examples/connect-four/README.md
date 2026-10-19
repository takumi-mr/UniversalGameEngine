# 四目並べ（Connect Four）— SDK とビルダーで作る拡張機能のサンプル

公開版の SDK（`@takumi-mr/uge-sdk`）とビルダー（`@takumi-mr/uge-extension-builder` の `uge-ext`）**だけ**で作った、Universal Game Engine のゲーム拡張機能です。
リポジトリのワークスペースには入っておらず、外部の作者と同じく GitHub Packages からパッケージをインストールして開発します。

- 7 × 6 の盤に交互に石を落とし、縦・横・斜めに 4 つ並べた人の勝ち（盤が埋まれば引き分け、投了あり）
- ルール（`GameRuleset` と zod の `actionSchema`）、3D の盤面（Three.js。Blender で作った盤と石のモデルを同梱。落下のアニメーション・置ける列の薄い石・勝ち筋の明滅）、
  効果音（Kenney の素材を同梱。石の着地に合わせて鳴らす）、ホストの i18n による日英の文言、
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
ホストは信頼する鍵（`EXTENSION_TRUSTED_KEYS`）で署名した `.ugex` だけを入れるので、ホストの管理者に公開鍵を渡した鍵で署名します（`npx uge-ext keygen` で鍵を作り、`npx uge-ext build . --pack --sign-key <秘密鍵>`。[ビルダーの README](../../packages/extension-builder/README.npm.md) の「署名」）。

## 構成

| ファイル                     | 内容                                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`               | エントリ。`defineGameExtension` でルール・人数・文言・盤面（`vueBoard(() => import("./Board.vue"))`）・テンソルアダプタをまとめる。サーバーも読むので、トップレベルで Vue を import しない                        |
| `src/rules.ts`               | ルール（`ConnectFourRuleset`）。状態は盤（`board[row][col]`）・手番・直前の手・勝ち筋。合法手は置ける列                                                                                                           |
| `src/Board.vue`              | 盤面。3D の盤（`ConnectFour3D`）を載せ、状態と置ける列を渡し、列のクリックを `DROP` にする。置けるかの判定は `useGameSession` の合法手（`can`）に任せ、ルールを書かない。文言は `t("games.connect_four.board.*")` |
| `src/three/ConnectFour3D.ts` | 3D の盤（SDK の `BaseThreeUI` を継承）。`board.glb` / `disc.glb` を `GLTFLoader` で読み、石の落下・薄い石・勝ち筋を描く。ルールの判定はしない                                                                     |
| `src/sound.ts`               | 効果音（`defineSoundProfile`）。着地の音は `fall.ts` の落ちる時間だけ遅らせる（`delayMs`）                                                                                                                        |
| `src/fall.ts`                | 石が落ちる時間（3D の動きと効果音で共有）                                                                                                                                                                         |
| `src/assets/`                | 同梱する素材（`models/*.glb`・`sounds/*.ogg`）と出典（`assets/README.md`）。コードからは `?url&no-inline` で import する                                                                                          |
| `models-src/build_models.py` | モデルを作る Blender のスクリプト（`blender -b --factory-startup -P models-src/build_models.py` で `src/assets/models/` を作り直す）                                                                              |
| `src/tensorAdapter.ts`       | 強化学習・外部ボット用の変換（自分の石 1 / 相手の石 -1 / 空き 0、actionId = 列）                                                                                                                                  |
| `src/rules.test.ts`          | ルールの単体テスト                                                                                                                                                                                                |

このプロジェクトは `npx @takumi-mr/uge-extension-builder init examples/connect-four --name @example/ext-connect-four --type connect_four` で作った雛形を書き換えたものです。

## 3D モデルと効果音の同梱

- 素材は `src/assets/` に置き、`import url from "./assets/models/board.glb?url&no-inline"` のように import します。`?url&no-inline` を付けると、ビルダーが base64 で JS に埋め込まず、ファイルのまま `dist/assets/` に出力し、その URL が入ります（`src/assets.d.ts` が型）。
- `three` はブラウザ向けのバンドルに入ります（盤面はホストの iframe の中で動くので、ホストからは受け取りません。ビルダー 0.1.25 から）。`devDependencies` に入れておきます。
- 3D の盤は盤面の遅延チャンク（`Board.vue` から import）の中だけで使います。`src/index.ts` のトップレベルで three を import しないでください（サーバーは three を渡しません）。
- 石の色は 1 つのモデルを席ごとの material で塗り分けます。モデルを増やさずに済み、バンドルも小さくなります（盤 約 230 KB・石 約 60 KB）。

## 更新するとき

- 拡張機能を更新してアップロードするたびに `package.json` の `version` を上げます（同じか古い版はアップロードできません）。
- 状態やアクションの形を変えたら、`src/index.ts` の `version`（ルールのバージョン）のメジャーを上げます。作成済みの部屋とリプレイは、ホストに残る古い版で動き続けます。

リポジトリの CI（`.github/workflows/examples.yml`）が、このサンプルを外部の作者と同じ手順（`npm ci` → `npm test` → `npm run typecheck` → `npm run check` → `npm run build`）で確かめます。サンプルを変える PR では lockfile のまま、SDK やビルダーを公開した後と毎日は、依存を範囲内の最新に上げてから確かめます。
