# @takumi-mr/uge-extension-builder

Universal Game Engine のゲーム拡張機能を作る・ビルドする・確かめるためのコマンド `uge-ext` です。SDK は [`@takumi-mr/uge-sdk`](https://github.com/takumi-mr/UniversalGameEngine/tree/main/packages/sdk) を使います。

## 必要なもの

- Node.js 20.19 以上
- GitHub Packages を読むトークン（`read:packages` 権限）。`npx ... init` を走らせる**前に**、ホームの `~/.npmrc` に次の 2 行を書いておきます（`init` が作るプロジェクトにも同じ `.npmrc` が入りますが、`init` 自体を取ってくる時点で要ります）。

  ```
  @takumi-mr:registry=https://npm.pkg.github.com
  //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
  ```

  ```bash
  export GITHUB_TOKEN=$(gh auth token)   # gh を使っている場合
  ```

  `~/.npmrc` に書きたくなければ、レジストリをその場で指定して `npx --@takumi-mr:registry=https://npm.pkg.github.com @takumi-mr/uge-extension-builder init ...` としても動きます（トークンの行は `~/.npmrc` か環境変数 `NPM_CONFIG_USERCONFIG` で指す `.npmrc` に要ります）。

  `npm error 404 ... '@takumi-mr/uge-extension-builder@*' could not be found` は、パッケージ名の誤りではなく、`@takumi-mr` を公開の npm（registry.npmjs.org）に探しに行っている（`.npmrc` が読まれていない）ことがほとんどです。`npm config get @takumi-mr:registry` が `https://npm.pkg.github.com` を返すか確かめてください。プロジェクトの中の `.npmrc` は、親のディレクトリに別の `node_modules` があると読まれないことがあります。

## 使い方

```bash
# 雛形からプロジェクトを作る（--template で題材を選ぶ。既定は basic = 石取り）
npx @takumi-mr/uge-extension-builder init my-game --type my_game --title "My Game" --minimal
cd my-game
npm install

npm run dev         # uge-ext dev .   … 開発サーバー。ブラウザで遊びながら作る（下の「開発サーバー」）
npm test            # vitest          … ルールのテスト（テストの道具 createTestMatch。下の「テストの道具」）
npm run typecheck   # vue-tsc
npm run check       # uge-ext check .  … ビルドして、ホストがインストール時に行う適合性テストを手元で走らせる
npm run analyze     # uge-ext analyze . … 自動で対局させ、複雑さ・公平さ・戦略性を数で出す（下の「ゲームの解析」）
npm run build       # uge-ext build . --pack  … dist/ と、管理画面からアップロードする .ugex を作る
```

作られるプロジェクトのルールには、雛形の題材が例として入っています。名前・型名・文言は自分のゲームのものになっているので、`src/rules.ts` の状態と手を書き換えて始めてください（`npm run dev` を開いたまま書き換えると、保存のたびに画面が差し替わります）。
作りたいゲームに近い雛形を `--template` で選ぶと、書き換える所が少なくて済みます（一覧は `uge-ext init --list-templates`）。

| `--template`    | 題材                        | 雛形に入っている書き方                                                                                                                   |
| --------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `basic`（既定） | 石取り（2 人・交互）        | いちばん小さい形。`GameRuleset` を直接書く・ヘルプ（図解・チュートリアル・ヒント）・強化学習用の変換                                     |
| `cards`         | 手札出し（2〜4 人）         | 手札・山札を `Secret` で隠す・`defineFlowRuleset`（配るのは `onStart`）・決定化（`determinizer.ts`）・部屋の設定（配る枚数）・拒否の理由 |
| `board`         | ブレイクスルー（6×6・2 人） | 盤上で駒を動かす `MOVE { from, to }`・画面の `useSelectAndMove`・チュートリアル・席 "2" は盤を回して描く・強化学習用の変換               |
| `simultaneous`  | ユニーク最大（2〜4 人）     | 全員が同時に伏せて出す（`turn: { active: "all" }`）・伏せた札の `Secret`・手を配らない `maskAction`・決定化                              |
| `puzzle`        | すべり石（1 人用）          | ルールとステージ集を分ける（`createXxxRuleset(stages)`）・やさしい順の段・星・部屋は終わらず次のステージへ・全ステージを解くテスト       |
| `canvas`        | 五目並べ（9×9・2 人）       | Vue を使わない盤面（`defineGameBoard` で Canvas 2D に描く。Three.js なども同じ形）・`ctx.i18n` の文言・`unmount` の片付け                |
| `react`         | ブレイクスルー（6×6・2 人） | 盤面を React で書く（`defineReactBoard`・フックの `useGameSession` / `useSelectAndMove` / `useBoardI18n`）・自前の CSS・チュートリアル   |

| コマンド                                                                                                         | 内容                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uge-ext init <dir> [--template <id>] [--name <package-name>] [--type <game_type>] [--title <name>] [--minimal]` | 雛形からプロジェクトを作る。`--template` で雛形を選ぶ（上の表。既定 `basic`、一覧は `uge-ext init --list-templates`）。型名（`MyGameRuleset` など）・CSS のクラス・表示名は type と `--title` から作る。`--minimal` は強化学習用の変換（`tensorAdapter.ts`）と効果音（`sound.ts`）を入れない。コーディングエージェント向けの `AGENTS.md`（と `CLAUDE.md`）も置く |
| `uge-ext build <dir> [--out <dir>] [--pack [<file.ugex>]] [--sign-key <file> \| --sign]`                         | バンドル（ブラウザ向け・サーバー向け・manifest.json）を作る。`--pack` で `.ugex` も作る。`--sign-key` で署名する（下の「署名」）                                                                                                                                                                                                                                 |
| `uge-ext audit <dir> [--json [<file>]]`                                                                          | ソースを決まりで調べる（下の「audit」）。見つかれば終了コード 1                                                                                                                                                                                                                                                                                                  |
| `uge-ext check <dir> [--out <dir>]`                                                                              | ビルドして適合性テスト（例外なく進むか・決定論・`Math.random` を使わない・合法手が `actionSchema` を通る・マスクできる）を走らせる。通らなければ終了コード 1                                                                                                                                                                                                     |
| `uge-ext pack <bundle-dir> [--out <file.ugex>] [--sign-key <file> \| --sign]`                                    | ビルド済みのバンドルを `.ugex` にする                                                                                                                                                                                                                                                                                                                            |
| `uge-ext keygen [--out <key-file>]`                                                                              | 署名の鍵を作る（既定 `uge-signing-key.txt`。上書きしない）。公開鍵を表示する                                                                                                                                                                                                                                                                                     |
| `uge-ext sign <bundle-dir \| file.ugex> [--sign-key <file> \| --sign]`                                           | ビルド済みのバンドル・作った `.ugex` に署名する                                                                                                                                                                                                                                                                                                                  |
| `uge-ext repo-index <file.ugex \| dir>... [--out <file>] [--base-url <url>] [--merge]`                           | `.ugex` からストアのカタログ `uge-repository.json` を作る（下の「ストアで配る」）                                                                                                                                                                                                                                                                                |
| `uge-ext analyze <dir> [--sweep <key>[=<v1>,...]] [--skill <n>] [--mirror <n>] [--json [<file>]]`                | ゲームを自動で対局させ、複雑さ・公平さ・戦略性を数で表す（下の「ゲームの解析」）                                                                                                                                                                                                                                                                                 |

できた `.ugex` は、ホストの管理者が管理画面（`/admin/extensions`）からアップロードします。同じ拡張機能を更新するときは `package.json` の `version` を上げてください。

### audit

`uge-ext audit .`（`npm run audit`）は、エントリからたどれるソース（`.ts`・`.vue`。テストや生成用のスクリプトは含まない）を決まりで調べます。
ホストは拡張機能のルールをサンドボックス、画面を sandbox の iframe で動かしますが、それでも署名はホストに「中身を確かめた」と伝えるものなので、署名する前に必ず通してください（拡張機能のリポジトリの CI で、テスト → audit → 署名）。

| 決まり            | 止めるもの                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `eval`            | `eval`・`new Function`・文字列の `setTimeout`                                                    |
| `computed-global` | `window[x]`・`globalThis[x]` のように計算した名前でグローバルを引く                              |
| `constructor`     | `.constructor`・`__proto__`（eval を使わずに eval する抜け道）                                   |
| `with`            | `with` 文                                                                                        |
| `dynamic-import`  | 文字列でない `import()`                                                                          |
| `network`         | `fetch`・`XMLHttpRequest`・`WebSocket`・`sendBeacon`・`window.open`・`location` への代入         |
| `storage`         | `localStorage`・`sessionStorage`・`indexedDB`・`document.cookie`（ホストのトークンが入っている） |
| `dom-injection`   | `innerHTML` への代入・`v-html`・`document.write`・`<script>` / `<iframe>` などの作成・`on*` 属性 |
| `messaging`       | `postMessage`・`parent` / `top` / `opener`・`Worker`・`BroadcastChannel`                         |
| `obfuscation`     | 500 文字を超える行・base64 / 16 進の長い塊・`\x` / `\u` のエスケープ・`_0x` の名前・`atob`       |

どうしても要る箇所は、その行か 1 行上に `// uge-audit-allow <決まり>: <理由>` と書くと通ります（報告に「review these」として残るので、レビューで必ず見てください）。
バンドルに入る依存のパッケージは中を調べず、一覧に出します（どのパッケージを入れたかもレビューしてください）。

これは悪意のある作者を止める仕組みではありません（JavaScript では決まりをすり抜ける書き方がいくらでもあります）。うっかり書いた危ないコードを止め、
すり抜けに使う書き方を禁じて、人のレビューが効く形にするためのものです。ホストの画面には CSP があり、外のサーバーへの通信はブラウザが止めます。

### 署名

ホストは、**ホストが信頼する鍵で署名した `.ugex` だけ**をインストールします（署名の無いもの・知らない鍵のもの・署名した後に書き換えたものは断り、
インストール済みでも読み込みません）。署名はコードを確かめた人（拡張機能のリポジトリの CI など）が付けるもので、鍵はホストに渡しません。

```bash
npx uge-ext keygen --out ~/.uge/signing-key.txt   # 一度だけ。表示された公開鍵をホストの管理者に渡す（EXTENSION_TRUSTED_KEYS）
npx uge-ext build . --pack --sign-key ~/.uge/signing-key.txt
# CI では秘密鍵を Secret に置き、環境変数 UGE_SIGNING_KEY に入れて --sign
UGE_SIGNING_KEY="$SIGNING_KEY" npx uge-ext build . --pack --sign
# 作った .ugex に後から署名する
npx uge-ext sign my-game-1.0.0.ugex --sign-key ~/.uge/signing-key.txt
```

秘密鍵はリポジトリに入れないでください。署名が表すのは「この鍵を持つ人が確かめた」ことなので、鍵が漏れたらホストの管理者に伝えて
`EXTENSION_TRUSTED_KEYS` から外してもらいます（その鍵で署名したバンドルはすべて読み込まれなくなります）。特定の版だけを止めることは、
ホストの管理画面からできます。

### ストアで配る

`.ugex` とカタログ（`uge-repository.json`）を静的なサイト（GitHub のリリース・GitHub Pages・S3 など）に置くと、ホストの管理者が
管理画面の「ストア」にカタログの URL を足すだけで、ゲームを探してインストール・更新できます（アップロードと同じく署名と適合性テストを確かめます）。

```bash
npx uge-ext repo-index my-game-1.0.0.ugex --out uge-repository.json --name "My games"
# .ugex を別の場所に置くなら URL の頭を渡す。--merge で前のカタログの版を残す
npx uge-ext repo-index dist/ --out uge-repository.json --base-url https://example.com/ugex/ --merge
```

カタログには `.ugex` の SHA-256・署名の鍵と、ゲームの説明・人数などが載ります。新しい版を出したらカタログも作り直してください（ホストは「更新あり」と出します）。

`uge-ext dev <dir> [--port <port>] [--host <host>]` で開発サーバーを開けます（既定 http://127.0.0.1:5170）。
止めるときは、開いている端末で Ctrl+C を押します。バックグラウンドで動かしたときは、待ち受けているポート（既定 5170）のプロセスを止めます（macOS / Linux: `kill $(lsof -t -i :5170)`、Windows: `netstat -ano | findstr :5170` で PID を調べて `taskkill /PID <PID> /F`）。
開発用の画面のログは、全員の手をマスクせずに出します（デバッグのため）。他の人にどう配られるかは、視点を切り替えた「状態」の欄と、テストの道具の `actionSeenBy` で確かめてください。

ビルドの状態は `GET /__uge/status`（JSON。`build`（何回目か）・`state`（`building` / `ok` / `error`）・`error`・`checks`（適合性テストの結果））で読めるので、スクリプトや CI から「ビルドと適合性テストが通ったか」を確かめられます（`/__uge/events` は同じ内容の Server-Sent Events）。

`uge-ext check` は、適合性テストの結果に**見える範囲の一覧**を添えます。`Secret` で包んでいない項目は観戦者を含む全員に平文で届くので、手札・山札・正解などを包み忘れていないかをここで確かめてください（それらしい名前の項目が平文なら ⚠ が付きます。失敗にはなりません）。

```
   👁  visible to everyone (spectators included):
        board
        hands.{player}   ⚠ wrap it in createSecret() if it should be hidden
   🔒 Secret:
        deck (nobody)
```

`uge-ext check` は、`GameDefinition.minPlayers` の人数で開始できるか（`start`）も確かめます。決定化（`GameDefinition.determinizer`）を書いたゲームでは、決定化した局面で合法手が本物と同じか・その視点でマスクし直すと元の見えている状態に戻るか（見えない部分を `createSecret` で包み直しているか）・ルールがそのまま動くかも確かめます（`determinizer`）。隠し情報があるのに決定化（`GameDefinition.determinizer`）が無いときは、探索系の AI とヒントが合法手からランダムに指すことを ℹ で知らせます（失敗にはなりません）。

版ごとの変更は CHANGELOG.md にあります。

## 開発サーバー（`uge-ext dev`）

ホストを立てずに、ブラウザで遊びながら作れます。`npm run dev` を開いたまま `src/` を保存すると、ビルドし直し、ページを読み込み直さずに同じ局面のまま盤面が差し替わります（開いているタブ・視点・ヘルプの章はそのまま。盤面の中の一時的な状態は消えます）。

- 全員の席を 1 画面で切り替えて遊べます（手番の人に自動で切り替えることもできます）。席を AI（ランダム / MCTS）にもできます。
- 一手戻す・同じ設定でやり直す・ルールの設定（`createOptions`）とシードを変える・1 手の持ち時間を付けて時間切れにする、ができます。
- 手はサーバーと同じ経路で検証されるので、着席していない・`actionSchema` に合わない・手番でない手は本番と同じ理由で拒否され、ログに出ます（`explainInvalidAction` の文言も）。
- 状態（完全な状態 / その視点で見える状態）と、適合性テスト（`uge-ext check` と同じ）の結果を画面で見られます。ビルドに失敗するとエラーが画面に出ます。
- 「ヘルプ」タブで、章・用語集・チュートリアル（実際に遊べる）・図解・部屋のルール・拒否の理由をホストと同じ部品で確かめられます（参照先の無い `[[用語]]` / `::board` は赤く出ます）。
- 効果音（`ui.sound`）は手が進むたびに鳴り、鳴らしたキーと BGM が一覧に出ます（`se` に無いキーは警告）。「ヒント」ボタンで MCTS のおすすめの手を盤面に出せます。

## ゲームの解析（`uge-ext analyze`・開発サーバーの「解析」タブ）

ゲームを自動で何百局も対局させ、**複雑さ・公平さ・戦略性**を数で表します。ルールの設定（`createOptions`）の 1 項目を振って値ごとに比べられるので、数値の調整に使えます。開発サーバーの「解析」タブでも同じものが動きます（左の「ルールの設定」で走らせ、表・グラフで比べ、JSON で保存できます）。

```bash
npm run analyze                                   # ランダム同士 200 局
npx uge-ext analyze . --skill 20 --mirror 10      # MCTS 対ランダム / MCTS 同士も（重い）
npx uge-ext analyze . --sweep size                # createOptions の size を入力欄の範囲で振る
npx uge-ext analyze . --sweep size=5,7,9 --option bonus=true --json report.json
```

- **複雑さ**（全員ランダム）: 1 局の手数、合法手の数（分岐係数）、一択の手の割合、ゲーム木の大きさ（1 局の Σ log10 合法手数）、異なる局面の数、1 手の計算時間。
- **公平さ**: 席ごとの勝率（95% 信頼区間）・引き分け率・席の偏りの検定（p 値）。ランダム同士と、`--mirror` で MCTS 同士。ランダムでの偏りは上手に指したときの偏りと違うことがあります（三目並べはランダムでは先手が大きく勝ち越すが、最善なら引き分け）。
- **戦略性**（`--skill`）: 1 席だけ内蔵の MCTS にしたとき、ランダムよりどれだけ勝てるか（上手さの効き）と、各局面で最善手とランダムな手の差（選択の重さ）。0 に近ければ運のゲームか、内蔵の MCTS では読み切れないゲームです。
- **ゲーム固有の指標**: SDK の `GameDefinition.analysis.metrics` に、終局した状態から点差などを返す関数を書くと、平均・分布を報告します。
- 同じ設定・シード（`--seed`）なら同じ報告になります。`--json` の報告には 1 局ごとの記録も入ります。

## テストの道具（`@takumi-mr/uge-extension-builder/testing`）

ビルダーに同梱したエンジンで、サーバーと同じ経路を通してルールを動かします（`uge-ext init` が作る `src/rules.test.ts` が例です）。

```ts
import { createTestMatch, SPECTATOR } from "@takumi-mr/uge-extension-builder/testing";

const match = createTestMatch(MyRuleset, { players: ["alice", "bob"], seed: "s1" });
match.act("alice", { type: "PLACE", index: 4 }); // 拒否されたら TestMatchError（理由つき）
expect(match.tryAct("bob", { type: "PLACE", index: 4 })).toMatchObject({ ok: false });
expect(match.view("bob").hand).toBe("?"); // 閲覧者ごとにマスクした状態
match.timeout(); // 締切まで時計を進めて時間切れにする（turnClock を付けた対局など）
match.playRandom(); // 終局まで合法手からランダムに指す
match.verifyReplay(); // リプレイで同じ展開になるか
```

- `createTestMatch(ruleset, { players, seed?, options?, turnClock?, start?, now? })`: 全員を着席させて開始した対局（`start: false` なら開始前で止める。`join()` / `start()` / `leave()` も呼べる）
- `act` / `tryAct`: クライアントからの手として指す。`tryAct` は `{ ok, rejection? }`（`scope` / `code` / `params`）を返す
- `state` / `view(viewer)` / `actionSeenBy(action, viewer)`: 完全な状態 / 閲覧者（プレイヤー ID か `SPECTATOR`）から見える状態 / その閲覧者に配られるアクション
- `activePlayers` / `legalActions(id)` / `result` / `finished`、`advance(ms)` / `timeout()`、`playRandom()` / `verifyReplay()`
- `createTestRng(seed)`: ルールセットを直接呼ぶテストの乱数

状態は凍結されるので、`reduce` が `state` を書き換えるとそこで落ちます。

## 決まりごと

- エントリ（`package.json` の `main`）のトップレベルで Vue・React・three を import しない（サーバーも読みます）。盤面は `vueBoard(() => import("./Board.vue"))` か `() => import("./Board")`（React）で遅延ロードにします。
- SDK は `@takumi-mr/uge-sdk` の公開エントリだけを import できます。ブラウザ向けのビルド（盤面）は SDK・vue・vue-i18n・vuetify・three・react・zod も含めて自分で持ち、ホストの iframe の中で動きます（ホストの Vuetify のコンポーネントは使えないので、色は `--v-theme-*` の CSS 変数で合わせます）。サーバー向けのビルド（ルール）は SDK・zod をホストから受け取り、それ以外のライブラリはバンドルに含まれます。
- バンドルには、プロジェクトに入っている `@takumi-mr/uge-sdk` の版が記録されます。ホストより新しい SDK でビルドしたものはホストで読めません。
- `uge-ext check` はこのビルダーに同梱したエンジンで確かめます。ビルダーと SDK は同じ系列（`~0.2`）をそろえてください（0.1.x の SDK のプロジェクトは、SDK の CHANGELOG の 0.2.0 の書き換えをして上げます）。
- ホストはサーバー向けのコード（ルール）を**サンドボックスの中で動かします**。Node の組み込み（`assert`・`node:fs` など）・`fetch`・タイマーは使えず、
  import していると `uge-ext build` が失敗します。1 回の呼び出し（`reduce` など）は既定で 5 秒、メモリは 256 MiB までです。
  ルールは受け取った状態を書き換えないでください（サンドボックスでは凍結して渡すので `TypeError` になります）。

## ライセンス

MIT
