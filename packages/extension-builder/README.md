# @engine/extension-builder — 拡張機能のビルダー（`uge-ext`）

> **このリポジトリの外でゲームを作る方へ**: これはワークスペースの中でビルダーを開発する人向けの文書です。
> 公開版 `@takumi-mr/uge-extension-builder` の使い方は [README.npm.md](https://github.com/takumi-mr/UniversalGameEngine/blob/main/packages/extension-builder/README.npm.md)（npm でインストールしたパッケージの README と同じ）を見てください。

ゲームの拡張機能（`extensions/<name>/`、SDK の雛形など。`package.json` と `index.ts` のあるパッケージ）を、
ホストが**実行時に読み込めるビルド済みのバンドル**にします。バンドルを置いたサーバーは、再ビルドせずにそのゲームを提供できます。

```bash
bun run ext:build extensions/tictactoe --out installed-extensions/tictactoe
# = bun packages/extension-builder/cli.ts build <拡張機能のディレクトリ> [--out <出力先>]（既定 <拡張機能>/dist）
```

| コマンド                                                                                                         | 内容                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uge-ext init <dir> [--template <id>] [--name <package-name>] [--type <game_type>] [--title <name>] [--minimal]` | SDK の雛形（`--template`。既定は石取りの `basic`、一覧は `--list-templates`）から、`@takumi-mr/uge-sdk` を使うプロジェクトを作る（リポジトリの外の作者向け）。型名・CSS のクラス・表示名は type（と `--title`）から作る。`--minimal` は強化学習用の変換と効果音を入れない                                                          |
| `uge-ext build <dir> [--out <dir>] [--pack [<file.ugex>]] [--sign-key <file> \| --sign]`                         | バンドルを作る。`--pack` で管理画面からアップロードする `.ugex` も。`--sign-key` / `--sign` で署名する                                                                                                                                                                                                                             |
| `uge-ext check <dir> [--out <dir>]`                                                                              | ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる（通らなければ終了コード 1）                                                                                                                                                                                                                                   |
| `uge-ext pack <bundle-dir> [--out <file.ugex>] [--sign-key <file> \| --sign]`                                    | ビルド済みのバンドルを `.ugex` にする（`build --pack` も同じ。`--sign-key` で署名する。`--sign` は環境変数 `UGE_SIGNING_KEY` の鍵）                                                                                                                                                                                                |
| `uge-ext audit <dir> [--json [<file>]]`                                                                          | ソースを決まりで調べる（`audit.ts`。エントリから相対パス・自分のパッケージ名の import でたどれる `.ts` / `.vue`。`@babel/parser` と `vue/compiler-sfc` で読む）。外への通信・ストレージ・HTML の差し込み・eval 系・難読化。`// uge-audit-allow <rule>: <理由>` で通す。組み込みのゲームが全部通ることを `audit.test.ts` が確かめる |
| `uge-ext keygen [--out <key-file>]`                                                                              | 署名の鍵（Ed25519。秘密鍵は PKCS#8 の base64）を作り、ホストの `EXTENSION_TRUSTED_KEYS` に入れる公開鍵を出す                                                                                                                                                                                                                       |
| `uge-ext sign <bundle-dir \| file.ugex> [--sign-key <file> \| --sign]`                                           | バンドルのディレクトリ（`signature.json` を書く。`EXTENSIONS_DIR` に置くとき）・`.ugex`（中に入れ直す）に署名する（`pack.ts`、形式は `@engine/sdk/extension/signature`）                                                                                                                                                           |
| `uge-ext repo-index <file.ugex \| dir>... [--out <file>] [--base-url <url>] [--merge]`                           | `.ugex` からストアのカタログ `uge-repository.json` を作る（`repoIndex.ts`、形式は `@engine/sdk/extension/repository`。下の「ストア（リポジトリ）」）                                                                                                                                                                               |
| `uge-ext dev <dir> [--port <port>] [--host <host>]`                                                              | 開発サーバー（下の「開発サーバー」）。ワークスペースでは `bun run ext:dev extensions/<name>`                                                                                                                                                                                                                                       |
| `uge-ext tournament <dir> [--agent <spec>]... [--games <n>] [--players <n>] [--json [<file>]] ...`               | AI（random / mcts / minimax）を総当たりで対戦させ、AI × AI の利得の表・Elo・メタゲームの均衡を出す（下の「AI の総当たり」）                                                                                                                                                                                                        |
| `uge-ext analyze <dir> [--sweep <key>] [--skill <n>] [--json [<file>]] ...`                                      | ゲームを自動で対局させ、複雑さ・公平さ・戦略性を数で表す（下の「ゲームの解析」）。ワークスペースでは `bun run ext:analyze extensions/<name>`                                                                                                                                                                                       |

## 開発サーバー（`uge-ext dev`、`dev.ts` + `playground/`）

ホスト（バックエンド・フロント）を立てずに、ブラウザで遊びながら拡張機能を作るための道具です。

- 拡張機能を `uge-ext build` と同じ方法で一時ディレクトリにビルドし、ファイルが変わるたびにビルドし直します。ビルドの後に適合性テスト（`uge-ext check` と同じ）も走らせ、結果を画面に出します。
- プレイグラウンド（`playground/`。静的ページ）が、ホストのフロントの盤面の iframe と同じ方法（`loadExtensionBundle`・`manifest.styles`、`ctx.integrations` は空・文言の木は `ctx.i18n.messages`）でバンドルを読み込み、盤面を `mount(el, ctx)` で載せます。バンドルは自分の Vue・SDK を持つので、ページの Vue は渡しません。作者自身のコードなので、iframe には入れずページの中で読みます。
- エンジンはブラウザの中で動き、手はテストの道具（下）でサーバーと同じ経路を通します。拒否された手は理由（`explainInvalidAction` の文言）をログに出します。
- できること: 全員の席を 1 画面で切り替える（手番の人に自動で切り替える）、席を AI（ランダム / MCTS。隠し情報はサーバーと同じく AI 視点でマスク）にする、一手戻す、時間切れにする（1 手の持ち時間を付けた対局）、ルールの設定（`createOptions`）・シードを変える、状態（完全な状態 / その視点で見える状態）を見る。
- 保存すると、**ページは読み込み直さずに**新しいバンドルを同じ経路（本番と同じ読み込み）で読み込み直し、文言・スタイルを差し替えて盤面を載せ直し、記録した手を新しいルールで指し直して同じ局面に戻します。開いているタブ・視点・ヘルプの章・スクロール位置は残り、盤面の中の一時的な状態（選択中の駒など）は消えます（ソースのまま差し替える HMR はしない。本番と同じ構成で動かすことを優先）。ルールが変わって指し直せない手があれば、そこまでで止めてログに出します。古いモジュールはメモリに残るので、50 回差し替えたらページを読み込み直します。新しいバンドルを読めなければ、前のビルドのまま動かし続けます。
- 状態は JSON を通して盤面に渡します（サーバーから届くのと同じ形。JSON にできない値に頼る盤面を見つけるため）。
- **ヘルプのプレビュー**（「ヘルプ」タブ。`playground/help/`）: 章・用語集・チュートリアル（実際に遊べる）・図解（本文から参照していないものも）・部屋のルール（今の対局の状態から）・拒否の理由。本文の構文木（`@engine/sdk/ui/helpMarkdown`）・図解の局面（`buildHelpScene`）・チュートリアル（`TutorialRunner`）はホストと同じ部品を使い、画面だけをプレイグラウンド用に作っています。参照先の無い `[[用語]]` / `::board` は赤く出します。
- **効果音**（`playground/sound.ts`）: `ui.sound` の `onAction` / `onStateChange` / `bgmFor` を、表示している視点（マスクした状態・`maskAction` した手）で評価して鳴らし、鳴らしたキーと BGM を一覧に出します（`se` に無いキーは警告）。開始・手番・勝敗の共通音はホストのものなので鳴らしません。
- **解析**（「解析」タブ。`playground/analysis/`）: 下の「ゲームの解析」を、左の「ルールの設定」で走らせます。設定の 1 項目を振った比較（表と、指標を選べる棒グラフ）、分布・席ごとの勝率（信頼区間つき）、JSON の保存。タブを切り替えても結果と実行中の解析は残ります。
- **ヒント**: 表示している視点の手番で、ホストと同じく MCTS（見えない情報があればその視点でマスクした局面）のおすすめの手を盤面の `hint` に渡します。`ui.help.hints` が無いと本番ではボタンが出ないことも知らせます。
- 見張りは、更新時刻と大きさが変わったファイルだけでビルドし直します（読んだだけの通知を無視する）。
- 公開版はビルド済みのプレイグラウンドを `dist/playground-dist/` に同梱します（`scripts/build.ts`）。ワークスペースでは、無いか古ければ `node_modules/.cache/uge-playground/` にビルドします（`playground/build.ts`）。

## ゲームの解析（`uge-ext analyze`・開発サーバーの「解析」タブ、`analyze.ts`）

ゲームを自動で何百局も対局させ、**複雑さ・公平さ・戦略性**を数で表します。ルールの数値（`createOptions`）を振って値ごとに比べられるので、手数・席の有利不利・運と実力の割合を見ながらルールを調整できます。本体は `@engine/shared/analysis/gameAnalysis.ts`（`analyzeGame` / `analyzeSweep`）で、CLI と開発サーバー（`POST /__uge/analyze`。ホストのサーバーと同じ `server/` のバンドルで計算し、進み具合と報告を NDJSON で返す）が同じものを使います。

```bash
uge-ext analyze <dir> [--game <type>] [--games 200] [--players <n>] [--seed analysis] [--max-steps 1000]
                      [--skill <n>] [--mirror <n>] [--iterations 200]
                      [--option <key>=<value>]... [--sweep <key>[=<v1>,<v2>,...]] [--json [<file>]]
# 例: 勝ち数の設定を 1〜5 で振り、MCTS 対ランダムも 20 局ずつ
bun run ext:analyze extensions/high-low --game high_low_match --sweep targetWins --skill 20
```

対局は 3 つの段に分けます（後の 2 つは任意。内蔵の MCTS を使うので重い）。

| 段                   | 誰が指すか                                        | 測るもの                                                                                                                                                                                                                                  |
| -------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| random（`--games`）  | 全員ランダム                                      | 手数・合法手の数（分岐係数）・一択の手の割合・見えない情報がある手の割合・ゲーム木の大きさ（1 局の Σ log10 合法手数）・異なる局面の数とその増え方・1 手の計算時間・席ごとの勝率（Wilson の 95% 区間）・引き分け率・席の偏りのカイ二乗検定 |
| skill（`--skill`）   | 1 席だけ MCTS（席は対局ごとに回す）、他はランダム | 上手さの効き（MCTS の席の平均得点 − 同じ席がランダムに指したときの平均得点。勝ち 1・引き分け 0.5・負け 0）                                                                                                                                |
| mirror（`--mirror`） | 全員 MCTS                                         | 上手な者どうしの席ごとの勝率・引き分け率                                                                                                                                                                                                  |

- MCTS の段では、探索した手ごとの評価から**選択の重さ**（最善手の評価 − 合法手の評価の平均。ランダムに選ぶと勝ちの見込みをどれだけ失うか）も測ります。
- **ゲーム固有の指標**は `GameDefinition.analysis.metrics`（SDK）に書きます。終局した状態から点差・残り枚数などを返す関数で、段ごとに平均・分布を報告します（文言は `games.<type>.analysis.<キー>`）。
- **再現できる**: ルールの乱数・ランダムな手・同時手番で先に出す人・MCTS の探索の乱数をすべて `seed` から決め、MCTS は思考時間でなく反復回数で打ち切るので、同じ設定なら同じ報告になります。`--json` の報告には設定と 1 局ごとの記録（シード・手数・勝った席・指標）が入り、外部の統計ツールで読めます。
- `options` はホストと同じく `createOptions` / `refineCreateOptions` を通し、通らなかったキーは知らせます。手はルールセットの手としてエンジンに渡し（組み込みのアクションは無効）、誰も指せず締切があれば時間切れにします（サーバーと同じ）。見えない情報があるときは MCTS にその人から見える状態だけを渡します（決定化が無ければランダムに指し、その旨を知らせる）。
- 知らせ（`notes`）: 検証を通らない設定・手数の上限までに終わらない・途中で止まる（誰も指せない。ルールの誤り）・ルールの例外・席の偏り（ランダムで p < 0.01、MCTS 同士で p < 0.05）・一択の手が半分以上・上手さがほとんど効かない・決定化が無く MCTS がランダムに指した・局面が頭打ち。
- **分かっている限界**: 局面の数は訪れたものの標本で、状態空間の大きさではありません（対称な局面も別に数える）。ランダムでの偏りは上手に指したときの偏りと違うことがあります（三目並べはランダムでは先手 59%・後手 29% ですが、最善なら引き分け）。内蔵の MCTS は弱い（反復が少なく、ロールアウトは 100 手で打ち切る）ので、長く深いゲームでは上手さの効きが小さく出ます。「面白さ」そのものは測れないので、ここにある数は手がかりとして読みます。

## AI の総当たり（`uge-ext tournament`、`tournament.ts`）

解析が「ルールの診断」なのに対し、こちらは **AI 群どうしの比較**です。登録した AI をたくさん対戦させて、AI × AI の利得の表・強さの並び（Bradley–Terry の Elo）・メタゲームの均衡を出します。表は小さい（AI の数 × AI の数）ので、ゲームの木が大きくても、強さの関係は厳密に・すぐ分かります。本体は `@engine/shared/analysis/tournament.ts`（`runTournament`）で、対局は解析と同じ道具（`playAnalysisGame`）で指します（隠し情報・同時手番・締切・シードによる再現は解析と同じ）。

```bash
uge-ext tournament <dir> [--game <type>] [--agent <spec>]... [--games 20] [--players <n>] [--seed tournament]
                         [--max-steps 1000] [--iterations 200] [--option <key>=<value>]... [--json [<file>]]
# spec: random | mcts[:反復回数] | minimax[:深さ]（既定: random mcts:50 mcts:400）
uge-ext tournament extensions/otrio --agent random --agent mcts:50 --agent mcts:300 --agent minimax:1 --games 20
```

- **2 人**: 全ての組み合わせを、席を入れ替えながら `--games` 局ずつ指します。出力は、強さの並び（Elo・平均得点・均衡での確率）、表（行の AI が列の AI と戦った平均得点。勝ち 1・引き分け 0.5・負け 0）、組み合わせごとの勝ち・引き分け・負けと得点の 95% 区間、先手の席の平均得点（0.5 より大きいほど先手有利）。
- **3 人以上**: 組み合わせが爆発するので、席ごとに AI を無作為に選ぶ対局（lineup）を標本として指し、AI ごとの平均得点を出します（表・Elo・均衡は出しません）。先手の基準は人数で割った値（1/N）です。
- **均衡**は、表を「2 人ゼロ和・対称」のゲームとみて乗法的更新（Hedge）で近似した混合戦略です。`あるAIだけが全員に勝つ` なら確率がほぼ 1 になり、`じゃんけん` のように循環していれば分散します。当てはまり（exploitability）が大きいときは知らせます。
- **再現できる**: 対局のシード・組み合わせの抽出を `--seed` から決め、探索は反復回数で打ち切るので、同じ設定なら同じ報告になります。`--json` は表・組み合わせごとの結果をそのまま書き出します。
- **AI は関数でも書ける**（プログラムから `runTournament` を使うとき）: `{ id, agent: { kind: "custom", choose: ({ playerId, state, legal, random }) => legal[0] } }`。`state` はその人から見える状態、`random` はシードから決まる乱数（`Math.random` の代わり）。学習済みモデルや手作りの評価関数を、同じ表に並べられます。
- **利得**: ゲームが利得（`GameResult.scores`。`extensions/README.md` の「結果と利得」）を返せば、表の得点は利得を `scoreRange` で 0〜1 に直した値になり、組み合わせごとの平均の利得（`payoff`）も出ます。勝ち・引き分け・負けは勝者から数えます。表がゼロ和（行と列の得点の和が 1）でないゲームでは、均衡は出しません（Elo は出ます）。
- **分かっている限界**: 利得を返さないゲームの得点は勝ち・引き分け・負け（1 / 0.5 / 0）だけです。Elo と均衡は「この AI たちを互いに戦わせたときの関係」で、ゲームそのものの値（先手必勝かなど）ではありません。内蔵の探索は弱いので、AI の強さの差は、探索の設定の差として読みます。

## テストの道具（`testing.ts`、公開名 `@takumi-mr/uge-extension-builder/testing`）

ビルダーが同梱しているエンジンでルールセットを動かすテストの道具です。SDK は実行時の依存を持たない決まりなので、エンジンを使う道具はビルダーに置いています（作者のプロジェクトでもビルダーは開発用の依存）。ワークスペースのテストからは `@engine/extension-builder/testing` で使えます。

```ts
import { createTestMatch, SPECTATOR } from "@takumi-mr/uge-extension-builder/testing";

const match = createTestMatch(MyRuleset, { players: ["alice", "bob"], seed: "s1" });
match.act("alice", { type: "PLACE", index: 4 }); // 拒否されたら TestMatchError（理由つき）
expect(match.tryAct("bob", { type: "PLACE", index: 4 })).toMatchObject({ ok: false });
expect(match.view("bob").hand).toBe("?"); // 閲覧者ごとにマスクした状態（SPECTATOR も）
match.timeout(); // 締切まで時計を進めて、手番の全員を時間切れにする
match.playRandom(); // 終局まで合法手からランダムに指す（終わらない・誰も指せないなら失敗）
match.verifyReplay(); // リプレイで同じハッシュになるか
```

- 手はサーバーの `dispatchAction` と同じ経路で指します: 開始前の手の拒否 → 着席の確認 → `validateClientAction`（構造 + `actionSchema`）→ 組み込みアクションを無効にして dispatch → 拒否の理由（`explainInvalidAction`、無ければ `NOT_YOUR_TURN` など）。
- 着席と開始はエンジンの組み込みの `JOIN` / `START`。`start: false` で開始前に止め、`join()` / `start()` を自分で呼べます。
- 時刻は対局の中の時計（`now`、既定 `DEFAULT_TEST_NOW`）で決まるので、締切・時間切れも決まった値で確かめられます。`advance(ms)` で進めます。
- 状態は開発時と同じく凍結されるので、`reduce` が `state` を書き換えるとそこで落ちます。ルールセットを直接呼ぶテストの乱数は `createTestRng(seed)`。
- 公開する型（`testing.d.ts`）は SDK の型だけで書き、`scripts/build.ts` が `ts.transpileDeclaration` で作ります（ワークスペースの名前の SDK を公開名に直す）。

## 配布（`@takumi-mr/uge-extension-builder`）

リポジトリの外の作者には `@takumi-mr/uge-extension-builder`（GitHub Packages、MIT、Node 20.19+）として配ります。
`bun run builder:build` で `packages/extension-builder/dist/` に公開用のパッケージを作ります（`scripts/build.ts`）。

- `cli.ts` と `testing.ts` を Bun.build で Node 向けの ESM（と遅延チャンク）にまとめ、**ワークスペースのコード（SDK・エンジン・適合性テスト）を同梱**します。
  作者のプロジェクトにエンジンを入れずに `uge-ext check` が動き、ビルダーはホスト（`@engine/extension-host`）に依存しません。
  外部の依存として残すのは vite・@vitejs/plugin-vue・es-module-lexer・fflate・zod だけで、vue と `@takumi-mr/uge-sdk` は peer（盤面のコンパイルと型に作者のものを使う）。
- `uge-ext init` の雛形は `packages/sdk/templates/<雛形>/`（`template.json` を持つディレクトリ。id・置き換える名前・入れるファイル）から、`template.json` と入れるファイルを `dist/templates/<id>/` にコピーしたもの。
  雛形を足すときはディレクトリと `template.json` を置くだけでよく、`init.test.ts`（ファイルの一覧・名前の置き換え）・`check.test.ts`（適合性テスト）・`audit.test.ts` が全部の雛形を確かめる。
  雛形のテスト（`rules.test.ts`）はワークスペースの `bun test` でも走り、`init` が `bun:test` → `vitest`・`@engine/extension-builder` → 公開名に直して配る。
  作るプロジェクトの依存の範囲（`PROJECT_DEPENDENCY_RANGES`）はホストに合わせ、`init.test.ts` がワークスペースの package.json と照合します。
- **manifest の `sdk`** は作者のプロジェクトに入っている `@takumi-mr/uge-sdk` の版です（ワークスペースの中では同梱した `SDK_VERSION`）。
  ビルダーは同梱した SDK でバンドルを確かめるので、それより新しい（互換でない）SDK のプロジェクトは断ります（`sdkVersion.ts`）。
- バージョンは `package.json` の `version` と `BUILDER_VERSION`（`init.ts`）を一緒に上げ、[CHANGELOG.md](./CHANGELOG.md) に節を足します（テストで照合。CHANGELOG は公開するパッケージにも入る）。
- `uge-ext check` は `start`（`GameDefinition.minPlayers` の人数で開始できるか）と、決定化があれば `determinizer`（決定化した局面で合法手が同じ・マスクし直すと元に戻る・`reduce` が動く。`checkDeterminizer`）も確かめ、隠し情報があるのに決定化が無いと知らせます（`ConformanceReport.notes` の `NO_DETERMINIZER`。失敗にはしない）。
- `uge-ext check` の出力には、適合性テストのほかに**見える範囲の一覧**が付きます（`@engine/shared/conformance/visibility`）。対局を進めながら状態を調べ、`Secret` で包んでいない項目（観戦者を含む全員に平文で届く）と、`Secret` の項目（本人だけ / 誰にも見えない / 一部 / 全員）を並べます。手札・山札・正解のような名前の項目が平文なら ⚠ を付けます。失敗にはしません（開発サーバーの画面にも出ます）。
- 公開は GitHub Actions（`.github/workflows/publish-packages.yml`）: `package.json` の `version` と `BUILDER_VERSION` を上げて main にマージし、
  `git tag builder-v<version> && git push origin builder-v<version>`。SDK を上げたときは SDK を先に公開する（ビルダーは SDK を peer に持つ）。
  Actions の画面から手動実行（dry-run も可）でき、ビルダーを変える PR では dry-run が走る。
  手元から公開するなら `bun run builder:build && npm publish ./packages/extension-builder/dist`。
  作者向けの説明は `README.npm.md`、ライセンスは `LICENSE`（MIT）。

## バンドルの中身

形式と manifest の型は [`@engine/sdk/extension/bundle`](../sdk/extension/bundle.ts) が正です。

```
<out>/
├── manifest.json      id / version（package.json）、sdk（ビルドした SDK のバージョン）、entry / serverEntry、styles、games、files（SHA-256）
├── index.js           ブラウザ向けのエントリ（拡張機能の index.ts と同じく、ゲームの配列かゲーム 1 つを default export）
├── chunks/*.js        盤面（vueBoard(() => import(...))）・効果音などの遅延チャンク
├── index.css          画面のスタイル（Vue の <style> をまとめたもの）
└── server/            サーバー向けのビルド（Node 向けに解決。盤面の .vue は空のモジュール）
    ├── index.js
    └── chunks/*.js
```

- **ブラウザ向けとサーバー向けを別にビルドする**: ルールはサーバーが正本として動かします。ブラウザ向けのビルドでは Node の組み込み
  （`assert` など）が空のモジュールに置き換わり、黙って挙動が変わる（例: 麻雀で使う riichi の一盃口判定は `assert.deepStrictEqual` に頼る）ので、
  サーバーは別にビルドした `server/` を読みます。ホストは `server/` を**サンドボックス**（[@engine/extension-sandbox](../extension-sandbox/README.md)。QuickJS）で
  動かし、そこでは Node の組み込みを import できないので、サーバー向けのビルドに Node の組み込みが残っているとビルドを失敗させます
  （黙って空のモジュールにも、インストールできないバンドルにもしない）。
- **ブラウザ向けは何も共有しない（形式 2）**: SDK・`vue`・`vue-i18n`・`vuetify`・`three`・`react`・`zod` もすべてバンドルに含めます。
  ホストはブラウザ向けのエントリを、ページではなく別オリジン扱いの iframe（`sandbox="allow-scripts"`）の中でだけ読み込むので、渡すものがありません
  （ホストのライブラリの版にも縛られません）。作者のプロジェクトに無い画面のライブラリ（React だけのプロジェクトの Vue など）は含めずに残します（使うと iframe の中で失敗します）。
  プロジェクトの SDK は 0.2.x が要ります（同梱した SDK と同じ系列。Vue の盤面が自分のアプリと vue-i18n を作れるのは 0.1.17 から。`sdkVersion.ts`）。
- **サーバー向けは SDK・zod を共有モジュールで受け取る**: サブゲームの解決などホストと同じ実体でなければ壊れるので、`import { z } from "zod"` を
  `const { z } = await globalThis.__UGE_SHARED__.import("zod")` に書き換えます（`rewriteSharedImports.ts`）。読み込む側（サンドボックス・ビルダー）は
  読み込む前に窓口を置きます。サーバー向けが import した画像・音源（`?url&no-inline`）は、ブラウザ向けのビルドの同じファイルを
  `globalThis.__UGE_ASSET_BASE__ + "assets/..."` で指します（ホストのページはバンドルの URL を置いてからサンドボックスで読み、アイコン・効果音をそこから取ります）。
- それ以外の依存（riichi・three の addons・他の拡張機能のコードなど）はバンドルに含めます。SDK の非公開のファイル（`@engine/sdk/GameRules` など）や
  エンジン実装（`@engine/shared`）を import しているとビルドが失敗します。
- 最後にサーバー向けのエントリを**バックエンドと同じ条件（Vue を提供しない）で読み込み**、中身から `games` を作ります。エントリのトップレベルで Vue を
  import しているなど、サーバーで読めないバンドルはここで失敗します。

## ストア（リポジトリ）

`.ugex` を並べたサイトを**リポジトリ**として、ホストの管理画面の「ストア」（`/admin/extensions/store`）から探してインストール・更新できる。
リポジトリは静的なファイルだけ（カタログ `uge-repository.json` と `.ugex`）で、サーバーは要らない。

```bash
# dist/ の .ugex からカタログを作る（url はカタログからの相対パス）
bun run ext:repo-index dist/ --out dist/uge-repository.json --name "My games"
# .ugex を別の場所（リリースの添付など）に置くなら URL の頭を渡す。--merge で前のカタログの版を残す
bun run ext:repo-index dist/ --out dist/uge-repository.json --base-url https://github.com/o/r/releases/download/v1.2.0/ --merge
```

カタログは「どこに何があるか」を教えるだけで、信頼の根拠ではない。ホストは取ってきた `.ugex` をカタログの SHA-256 と照合したうえで、
アップロードと同じく署名（`EXTENSION_TRUSTED_KEYS`）と適合性テストを確かめる。ゲームの説明・人数などはビルダーがサーバー向けのエントリを読んで載せる
（この版のビルダーで読めないバンドルは manifest の名前だけ）。ホスト側は [apps/backend/README.md](../../apps/backend/README.md) の「ストア（リポジトリ）」。

## インストール

**管理画面から（推奨）**: 署名した `.ugex` を作り、管理者（バックエンドの `ADMIN_USERS` と、管理画面で任命したユーザー）がゲーム選択画面の「拡張機能の管理」（`/admin/extensions`）からアップロードします。ホストは信頼する鍵（`EXTENSION_TRUSTED_KEYS`）で署名したものだけを入れます（鍵は `uge-ext keygen`。手元の開発では `EXTENSION_ALLOW_UNSIGNED=true` で署名なしも読める）。ストアのリポジトリに置いて、管理画面の「ストア」から入れることもできます（上の「ストア（リポジトリ）」）。
サーバーの再起動は要りません。同じ拡張機能の新しい版（package.json の version を上げたもの）をアップロードすると更新になり、古い版は進行中の部屋とリプレイのために残ります。インストール前に適合性テスト（例外・決定論・`Math.random`・`actionSchema`・マスク）を行い、通らなければ理由を表示して入れません。

```bash
bun run ext:build extensions/tictactoe --pack --sign-key <秘密鍵>   # dist/ と dist の隣に <id>-<version>.ugex
bun packages/extension-builder/cli.ts pack <バンドルのディレクトリ> [--out <file.ugex>] [--sign-key <秘密鍵>]   # ビルド済みのものを .ugex にする
```

**手で置く**: バックエンドの `EXTENSIONS_DIR`（既定はリポジトリ直下の `installed-extensions/`。gitignore 済み）の下に出力ディレクトリを置いて再起動します。

どちらの場合も:

- バックエンド・AI ワーカー・学習サーバーは、署名を確かめてから `server/index.js` をサンドボックス（QuickJS）の中で読み込んで登録します（`apps/backend/extensions/`、`readBundleAt`）。
- フロントは起動時とゲーム一覧を開いたとき（と、知らないゲームの URL を開いたとき）に `GET /extensions` の一覧を読み、ルール・文言・ヘルプ・効果音は `server/index.js` をページの中のサンドボックスで読んで登録します
  （`apps/frontend/src/extensionBundles/remoteExtensions.ts`）。盤面は `index.js` と `styles` を sandbox の iframe（`board-frame.html`）の中でだけ読み込みます。
- 組み込みの拡張機能と同じ `type` のバンドル、SDK のバージョンが合わない（ホストより新しい・メジャーが違う）バンドル、
  manifest とエントリの中身が食い違うバンドルは登録しません。

バンドルのコードはサーバーでもブラウザでもページ・プロセスの権限を持たずに動きますが、ゲームの中身（ルールの公平さ・表示）までは確かめません。署名の鍵は、中身を確かめる人（拡張機能のリポジトリの CI など）だけが持ちます。
