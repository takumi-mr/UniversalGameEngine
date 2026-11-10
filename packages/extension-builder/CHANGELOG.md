# 変更履歴 — `@takumi-mr/uge-extension-builder`

ビルダー（`uge-ext`）の版ごとの変更です。書式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に倣います。

**版の決まり**: 0.x の間は、**マイナー（0.x.0）を上げたら破壊的変更**、パッチ（0.1.x）は追加と修正だけです。
ビルダーは SDK・エンジン・適合性テストを同梱し、SDK（`@takumi-mr/uge-sdk`）を `~<SDK の版>` の peer に持ちます。SDK を上げたら SDK を先に公開します。
版を上げるときは `package.json` の `version`・`BUILDER_VERSION`（`init.ts`）・この CHANGELOG を一緒に更新します（`changelog.test.ts` が照合します）。

## [Unreleased]

## [0.2.5] - 2026-11-10

SDK `~0.2.3` を同梱する。利得ベクトル（`GameResult.scores` / `GameRuleset.scoreRange`）を、探索・学習・解析・総当たり・適合性テストが使う。

### 追加

- 適合性テスト `scores`（利得を返すゲームだけ）: 利得が全員分あって有限か、`scoreRange` が有効で、利得が範囲に収まるか。
- `uge-ext analyze` の席ごとの結果に `payoff`（平均の利得そのもの。ゲームの単位）。得点（`score`）は、利得を範囲で 0〜1 に直した値になる。
- `uge-ext tournament`: 利得があれば、表の得点を利得（0〜1 に直した値）から出し、組み合わせごとの平均の利得（`aPayoff` / `bPayoff`）も出す。勝ち・引き分け・負けは勝者から数える。表がゼロ和でない（行と列の得点の和が 1 でない）ゲームは、均衡を出さない（`zeroSum: false`）。

### 変更

- 内蔵の探索 AI（MCTS / ISMCTS / Minimax）が、利得があれば利得の大きさで手を選ぶ（今までは勝ち・引き分け・負けだけ。同じ勝ちでも大きく勝つ手を選べる）。
- 学習サーバーの報酬は、利得があれば 0〜1 に直した値を -1〜1 にしたもの（引き分けの水準が 0）。利得が無いゲームは今までどおり（勝 1 / 負 -1 / 引分 0.5）。

## [0.2.4] - 2026-11-10

AI 群どうしの比較（総当たり）を足した。解析が「ルールの診断」なのに対し、AI × AI の利得の表・強さの並び・メタゲームの均衡を出す。

### 追加

- `uge-ext tournament <dir> [--agent <spec>]... [--games <n>] [--players <n>] [--seed <s>] [--json [<file>]]`: AI（`random` / `mcts[:反復回数]` / `minimax[:深さ]`）を総当たりで対戦させる。2 人は全ての組み合わせを席を入れ替えながら指し、表・Bradley–Terry の Elo・メタゲームの均衡（乗法的更新で近似）を出す。3 人以上は席ごとに AI を無作為に選ぶ対局の平均得点を出す。同じ設定なら同じ報告になる。
- プログラムから使う `runTournament`（`@engine/shared/analysis/tournament`）。AI は関数（`{ kind: "custom", choose }`）でも書けるので、学習済みモデルや手作りの評価関数も同じ表に並べられる。
- `@engine/shared/analysis/metaGame`: `bradleyTerryElo`・`nashMixture`（表だけから計算するので、ゲームが大きくても厳密に・すぐ出る）。

## [0.2.3] - 2026-11-10

席の数の伝え方をそろえた。人数を変えられるゲームが、道具によって席が足りなくなる（解析だけ 3〜4 人が全局エラーになるなど）のを防ぐ。

### 追加

- 適合性テスト（`uge-ext check`・ホストのインストール時）に `seats`: `minPlayers`〜`maxPlayers` のどの人数でも、全員が座れる席をルールセットが作るか。ホストのカスタムマッチと同じ書き方（`options.playersConfig` の長さ）だけで人数を伝え、`playerIds` のような先回りの手掛かりは渡さない。`playersConfig` を読まないゲームは、席の数を決める整数の作成時オプション（例 `seats`）があれば通る。

### 変更

- `uge-ext analyze`・`createTestMatch`（`@takumi-mr/uge-extension-builder/testing`）・適合性テストの対局は、人数ぶんの `playersConfig` を `getInitialState` に渡す（今までは何も渡さず、既定の席数が足りないゲームの 3 人目以降が座れなかった）。`options` で `playersConfig` を指定していればそちらを使う。
- 席が足りないときのエラーに、ルールセットが作った席の数と直し方を添える（`p3 could not take a seat: the ruleset created 2 seat(s) for 3 player(s). ...`）。

## [0.2.2] - 2026-11-10

SDK `~0.2.2` を同梱する（`IAITensorAdapter.spec`: テンソルの形の宣言。ビルダーの動作は変わらない）。

## [0.2.1] - 2026-10-19

SDK `~0.2.1` を同梱する。

### 追加

- 適合性テスト（`uge-ext check`・ホストのインストール時）に `messageSyntax`: 文言（`ui.messages`）のうちホストが vue-i18n で読むもの（盤面の文言・`name`・`description`・`analysis`）が、vue-i18n のメッセージ構文として読めるか（`mail@example.com` や `{a, b}` のように `@` `{` `}` をそのまま書くと、表示するときに例外になる）。`rules`・ヘルプ・`options` は生の文字列として読むので見ない。解析は vue-i18n と同じ `@intlify/message-compiler`。

## [0.2.0] - 2026-10-19

SDK `~0.2.0` を同梱する（Vue で盤面を書く道具が `@takumi-mr/uge-sdk/vue` に移った版）。**破壊的変更**: 作者のプロジェクトの SDK も 0.2.x が要る。

### 変更

- `uge-ext init` の雛形の Vue の盤面は `@takumi-mr/uge-sdk/vue` から `useGameSession` などを import する。作るプロジェクトの SDK は `~0.2.0`。
- 作者のプロジェクトの SDK が 0.1.x ならビルドを断る（`MIN_BUNDLED_SDK` は 0.2.0。0.x はマイナーが違うと互換でなく、0.2.x のホストは 0.1.x のバンドルを読まない）。SDK を `~0.2.0` に上げ、SDK の CHANGELOG の 0.2.0 の書き換えをする。
- 共有モジュールの `@engine/sdk/ui/vueBoard` を `@engine/sdk/vue` にした。

## [0.1.25] - 2026-10-19

SDK `~0.1.17` が必要です（作者のプロジェクトの SDK も 0.1.17 以上）。

### 変更

- **ブラウザ向けのビルドは何も共有しない（バンドルの形式 2）**: SDK・`vue`・`vue-i18n`・`vuetify`・`three`・`react`・`zod` をすべてバンドルに含める。ホストは盤面を別オリジン扱いの iframe の中で動かし、ページの Vue などを渡さない（ホストのライブラリの版にも縛られない）。作者のプロジェクトに無い画面のライブラリは含めずに残す（使うと iframe の中で失敗する）。`process.env.NODE_ENV` は `"production"` に置き換える。
- サーバー向けのビルドで、`?url&no-inline` などで import した画像・音源を、ブラウザ向けのビルドの同じファイル（`globalThis.__UGE_ASSET_BASE__ + "assets/..."`）にする（ホストのページはサーバー向けのエントリをサンドボックスで読み、アイコン・効果音をそこから取る）。ブラウザ向けに出ていないものは data URI。
- ブラウザ向けのビルドでホストの実装（`@engine/shared` など）を import するとビルドを失敗させる。
- プロジェクトの SDK が 0.1.17 より前ならビルドを断る（iframe の中で Vue の盤面が自分のアプリと vue-i18n を作れる版が要る）。
- 開発サーバー（`uge-ext dev`）: バンドルに共有モジュールを渡さず、盤面に `integrations` を渡さない（ホストの iframe と同じ条件。文言の木は `ctx.i18n.messages`）。

### 移行

- 盤面がホストの Vuetify のコンポーネント（`<v-btn>` など）を使っていたら、普通の要素にするか、`vueBoard(loader, { setupApp })` で自分の Vuetify を入れる。色はホストのテーマの CSS 変数（`rgb(var(--v-theme-primary))` など）がそのまま使える。
- `vue-i18n`・`three`・`react` をプロジェクトの依存に入れておく（バンドルに入る）。

## [0.1.24] - 2026-10-19

SDK `~0.1.16` が必要です。

### 追加

- React で書いた盤面（`.tsx` / `.jsx`。`@takumi-mr/uge-sdk/react` の `defineReactBoard`）をビルドできるようにした。`react`・`react/jsx-runtime`・`react-dom`・`react-dom/client` はホストが渡すのでバンドルに含めない。JSX はいつも本番用のランタイム（`react/jsx-runtime`）に変換する（`NODE_ENV` によって開発用のランタイムがバンドルに入らないように）。
- サーバー向けのビルドで、`.vue` に加えて `.tsx` / `.jsx` も空にする（サーバーは React を持たない。JSX は盤面のファイルだけに書く）。
- `uge-ext init --template react`: 盤面を React で書く雛形（ブレイクスルー。`useGameSession`・`useSelectAndMove`・`useBoardI18n`・チュートリアル）。作るプロジェクトは `react` / `react-dom` / `@types/react` を入れ、`tsconfig.json` を `jsx: "react-jsx"`、型チェックを `tsc` にする（Vue は入れない）。
- 開発サーバー（`uge-ext dev`）が React の盤面にも React を渡す。

## [0.1.23] - 2026-10-19

SDK `~0.1.15` が必要です。

### 追加

- `uge-ext repo-index <.ugex | ディレクトリ>... [--out <カタログ>] [--name <名前>] [--description <説明>] [--base-url <URL>] [--merge]`:
  `.ugex` から拡張機能のリポジトリ（ストア）のカタログ `uge-repository.json` を作る。カタログと `.ugex` を静的なサイト
  （GitHub のリリース・GitHub Pages・S3 など）に置き、ホストの管理画面の「ストア」にカタログの URL を足すと、管理者がゲームを探してそのままインストール・更新できる。
  `.ugex` ごとに SHA-256・大きさ・署名の鍵（keyId）と、サーバー向けのエントリから読んだゲームの説明・絵文字・人数・分類・ロケールごとの名前と説明を載せる。
  `--base-url` は `.ugex` の URL の頭（無ければカタログからの相対パス）、`--merge` は既存のカタログの版を残す。

## [0.1.22] - 2026-10-18

SDK `~0.1.15` が必要です。

### 追加

- `uge-ext init --template <id>` で雛形を選べるようにした。`basic`（石取り。これまでの雛形で既定）に加えて:
  - `cards`（手札出し。2〜4 人・手札と山札を `Secret` で隠す・`defineFlowRuleset`・決定化・部屋の設定）
  - `board`（ブレイクスルー。盤上で駒を動かす・`useSelectAndMove`・チュートリアル・強化学習用の変換）
  - `simultaneous`（ユニーク最大。全員が同時に伏せて出す・`maskAction`・決定化）
  - `puzzle`（すべり石。1 人用・ルールとステージ集を分ける・全ステージを解いて最短手数を確かめるテスト）
  - `canvas`（五目並べ。Vue を使わず `defineGameBoard` で Canvas 2D に描く・`ctx.i18n`）

  `uge-ext init --list-templates` で一覧を出す。

- 開発サーバー（`uge-ext dev`）が、フレームワークを使わない盤面に文言 `ctx.i18n` を渡す（SDK 0.1.15）。
- `AGENTS.md` のファイルの表と「この雛形について」（雛形ごとの注意）を、選んだ雛形に合わせて書く。

### 変更

- `basic` の雛形のテスト（`src/rules.test.ts`）に、取りすぎの拒否・勝ち・投了を足した。`--minimal` でないときは強化学習用の変換のテスト（`src/tensorAdapter.test.ts`）も入る。

## [0.1.21] - 2026-10-18

SDK `~0.1.14` が必要です。

### 変更

- 同梱の SDK を 0.1.14 にした（重複なしの抽選 `sample` / `takeRandom`）。

## [0.1.20] - 2026-10-18

SDK `~0.1.13` が必要です。

### 変更

- 同梱の SDK を 0.1.13 にした（乱数の抽選の共通部品 `chance` / `pickOne` / `pickIndex` / `shuffleInPlace` / `shuffled` / `weightedChoice` / `createWeightedTable` / `weightedDrawMany`）。SDK 0.1.13 で書いた拡張機能を `check` / `analyze` / `dev` / `createTestMatch` で動かせる。

## [0.1.19] - 2026-10-18

SDK `~0.1.12` が必要です。

### 追加

- `uge-ext init` が、コーディングエージェント（Claude Code・Codex・Cursor など）向けの作業ガイド `AGENTS.md` と、それを取り込む `CLAUDE.md` を置くようにした。API の説明は書き写さず、インストールした版の SDK・ビルダーの README を指す。完成の基準（`test` / `typecheck` / `check` / `audit` / `build`、開発サーバーで終局まで遊ぶ）・ルールと画面の決まり・してはいけないことをまとめてある。人が「〇〇を作って」と頼むだけで済むようにするため。

## [0.1.18] - 2026-10-18

SDK `~0.1.12` が必要です。

### 追加

- `uge-ext audit <dir> [--json [<file>]]`（雛形の `npm run audit`）: エントリからたどれるソース（`.ts`・`.vue`）を決まりで調べる。外への通信（`fetch`・`WebSocket`・`sendBeacon`・`location`）・ストレージ（`localStorage`・`document.cookie`）・HTML の差し込み（`innerHTML`・`v-html`・`<script>`）・ページの外とのやりとり（`postMessage`・`Worker`）と、レビューを効かなくする書き方（`eval`・`new Function`・計算した名前でのグローバルの参照・`.constructor`・文字列でない `import()`・難読化）を見つけると終了コード 1。どうしても要る箇所は `// uge-audit-allow <rule>: <理由>` で通す（報告に残る）。バンドルに入る依存のパッケージを一覧に出す。署名する前に CI で走らせる。

## [0.1.17] - 2026-10-18

SDK `~0.1.12` が必要です。

### 追加

- 拡張機能の署名: `uge-ext keygen`（Ed25519 の鍵を作る）、`uge-ext sign <bundle-dir | file.ugex>`、`uge-ext build --pack` / `uge-ext pack` の `--sign-key <file>`（`--sign` なら環境変数 `UGE_SIGNING_KEY`）。manifest.json への署名を `signature.json` に置く（manifest.files に全ファイルの SHA-256 があるので、バンドル全体を守る）。ホストは信頼する鍵（`EXTENSION_TRUSTED_KEYS`）で署名したバンドルだけをインストール・読み込みするようになった。

## [0.1.16] - 2026-10-18

SDK `~0.1.12` が必要です。

### 変更

- サーバー向けのビルドで Node の組み込み（`assert`・`node:fs` など）を import していると、ビルドが失敗するようにした。ホストは拡張機能のサーバー向けのコードをサンドボックス（QuickJS）の中で動かすようになり、そこでは Node の組み込みを使えないため（以前のビルダーで作ったバンドルも、Node の組み込みを使っていればインストールできない）。組み込みを使わずに書くか、Node の無い環境で動くパッケージをバンドルに含める。

## [0.1.15] - 2026-10-18

SDK `~0.1.12` が必要です。

### 追加

- `uge-ext analyze`: ゲームを自動で対局させ、複雑さ（手数・合法手の数・一択の手・ゲーム木の大きさ・異なる局面・1 手の計算時間）・公平さ（席ごとの勝率と 95% 信頼区間・引き分け率・席の偏りの検定）・戦略性（`--skill`: 1 席だけ内蔵の MCTS にしたときにランダムよりどれだけ勝てるか・選択の重さ。`--mirror`: MCTS 同士の席ごとの勝率）を数で表す。`--sweep <key>[=値,...]` で `createOptions` の 1 項目を振って値ごとに比べる。`--json` で報告（1 局ごとの記録つき）を書き出す。同じ設定・シードなら同じ報告になる。SDK の `GameDefinition.analysis.metrics` に書いたゲーム固有の指標も報告する。
- `uge-ext dev` の「解析」タブ: 同じ解析を左の「ルールの設定」で走らせ、設定を振った比較を表とグラフで見て、JSON で保存できる（開発サーバーの `POST /__uge/analyze`）。
- `uge-ext init` が作る `package.json` に `npm run analyze` を足した。

## [0.1.14] - 2026-10-08

SDK `~0.1.11` が必要です。

### 修正

- 同梱の探索 AI（開発サーバーの AI の席・ヒント）が、同時手番で「まだ出していない相手は AI の手を見てから選ぶ」ものとして読み、損な手を選んでいた。全員が互いの手を見ずに選ぶものとして読む（decoupled UCT）。
- 同梱の MCTS が、ルールの中の乱数（山札・ダイス）の結果を最初の 1 回分に固定して読んでいた。読むたびに引き直す。

## [0.1.13] - 2026-10-08

SDK `~0.1.10` が必要です。

### 追加

- `uge-ext check` の `finishedResult`: 終局した状態で `checkWinCondition` が決着を返すか確かめる（`status` を見て「決着なし」を返すと、勝者の記録・レーティングが取れない）。

### 変更

- README に、開発サーバーの止め方（バックグラウンドで動かしたとき）と、画面のログは手をマスクしないことを書いた。開発サーバーの画面にも同じ注記を出す。

## [0.1.12] - 2026-10-08

SDK `~0.1.9` が必要です。

### 追加

- `uge-ext init` が、雛形の型名（`MyGameRuleset` など）・CSS のクラス・表示名を作るゲームのもの（type と `--title`）にする。`--minimal` で強化学習用の変換（`tensorAdapter.ts`）と効果音（`sound.ts`）を入れない。

- `uge-ext check` の `determinizer`（`GameDefinition.determinizer` があるゲームだけ）: 対局を進めながら、見えない情報があるプレイヤーの視点ごとに、決定化した局面で (1) 合法手が本物と同じ、(2) その視点でマスクし直すと元の見えている状態に戻る（見えない部分を `createSecret` で包み直し、見えている値を変えていない）、(3) 合法手で `reduce` が例外にならない、を確かめる。

### 変更

- `uge-ext init` の雛形の盤面が、文言をホストの i18n（`t("games.<type>.board.*")`）で読むようにした。作るプロジェクトの devDependencies に `vue-i18n` を入れる。
- `uge-ext init` の最後の案内に、作ったディレクトリの名前を入れる（`次に: cd my-game && npm install && npm run dev`）。
- README に、`init` の前に `~/.npmrc` を書く手順・404 のときの見分け方・`/__uge/status` を足した。
- 開発サーバー: 状態のチェックボックスのラベルを固定し（「完全な状態を表示する」）、今どちらを出しているかを下に書く。ヘルプの番号付きリストの番号が切れないようにした。

### 修正

- `uge-ext --help`（`-h` / `help`）が終了コード 2 になっていた。標準出力に使い方を出して 0 で終わる。

## [0.1.11] - 2026-10-08

SDK `~0.1.8` が必要です。

### 変更

- 開発サーバー（`uge-ext dev`）は、ビルドし直したときにページを読み込み直さず、新しいバンドルを本番と同じ経路で読み込み直して盤面を差し替える（タブ・視点・ヘルプの章・スクロール位置が残る）。

## [0.1.10] - 2026-10-08

SDK `~0.1.8` が必要です。

### 追加

- `uge-ext check` の `start`: `GameDefinition.minPlayers` の人数で開始できるかを確かめる（サーバーはその人数で開始する。`defineFlowRuleset` の `minPlayers` と食い違うと部屋が始まらない）。
- `uge-ext check` の知らせ（失敗にはしない）: 隠し情報があるのに決定化（`GameDefinition.determinizer`）が無いと、探索系の AI とヒントが合法手からランダムに指すことを知らせる（`NO_DETERMINIZER`）。
- 開発サーバー（`uge-ext dev`）のヘルプのプレビュー: 章・用語集・チュートリアル（遊べる）・図解（本文から参照していないものも）・部屋のルール・拒否の理由を、ホストと同じ部品で描く。参照先の無い `[[用語]]` / `::board` は赤く出す。
- 開発サーバーの効果音: `ui.sound` の `onAction` / `onStateChange` / `bgmFor` を表示している視点で評価して鳴らし、鳴らしたキー（`se` に無いキーは警告）と BGM を一覧に出す。
- 開発サーバーのヒント: 表示している視点の手番で MCTS のおすすめの手を盤面に渡す（`ui.help.hints` が無いと本番では出ないことも知らせる）。

### 修正

- 開発サーバーが、ファイルを読んだだけ（ビルドが画像を読むなど）の通知でビルドし直していた。更新時刻と大きさが変わったときだけビルドし直す。

## [0.1.9] - 2026-10-08

SDK `~0.1.7` が必要です。

### 追加

- 見える範囲の一覧: `uge-ext check` の出力と開発サーバー（`uge-ext dev`）の画面に、状態のどの項目が平文で全員（観戦者を含む）に届き、どれが `Secret` で誰に見えるか（本人だけ / 誰にも見えない / 一部 / 全員）を出す。手札・山札・正解のような名前の項目が平文なら ⚠ を付ける（失敗にはしない）。(#176)
- 公開するパッケージに CHANGELOG.md を同梱する。(#176)

## [0.1.8] - 2026-10-08

SDK `~0.1.7` が必要です。

### 追加

- 開発サーバー `uge-ext dev <dir>`: ホスト無しにブラウザで遊びながら作れる。全席の切り替え・AI の席（ランダム / MCTS）・一手戻す・時間切れ・状態の表示・適合性テストの結果。保存するとビルドし直し、同じ局面に戻る。(#175)
- テストの道具 `@takumi-mr/uge-extension-builder/testing`: `createTestMatch` がサーバーと同じ経路で手を指す（`act` / `tryAct`・`view`・`timeout`・`playRandom`・`verifyReplay`、`createTestRng`）。(#175)
- `uge-ext init` が `dev` / `test` のスクリプトと、テストの道具を使う vitest の `src/rules.test.ts` を作る。(#175)

## [0.1.7] - 2026-10-08

SDK `~0.1.6` が必要です。

### 変更

- 同梱のエンジンを SDK 0.1.6 に合わせた（部屋の持ち時間 `turnClock`、`defineFlowRuleset`）。(#173)

## [0.1.6] - 2026-10-08

### 追加

- `uge-ext check` が作成時オプションの既定値を確かめる（`createOptionDefaults`: 既定値が検証を通り、省いたときと同じ初期状態になる）。(#170)

## [0.1.5] - 2026-10-07

### 修正

- 同梱の SDK を 0.1.4 に合わせた。(#166)

## [0.1.4] - 2026-10-07

### 追加

- 盤面が `?url&no-inline` で import したファイル（3D モデル・画像・音源）を、JS に埋め込まずバンドルの `assets/` に出力する。(#165)

## [0.1.3] - 2026-10-03

### 変更

- 同梱の SDK を 0.1.3 に合わせた。(#146)

## [0.1.2] - 2026-10-01

### 追加

- `uge-ext check` がヘルプを検査する（文言のそろい・図解と用語の参照・チュートリアルを通して遊べるか）。雛形にヘルプの例を入れた。(#142)

## [0.1.1] - 2026-09-27

### 追加

- ゲームの画像（`ui.icon` / `ui.background`）をバンドルに含める。雛形にアイコンを入れた。(#135)

## [0.1.0] - 2026-09-27

最初の公開版（GitHub Packages）。`uge-ext init / build / check / pack`。(#128〜#134)
