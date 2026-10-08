# AGENTS.md — Universal Game Engine

AI コーディングエージェント（Claude Code, Codex, Cursor 等）と新規参加者向けの作業ガイド。
プロジェクトの思想・詳細な設計は [README.md](./README.md) と各パッケージの README を参照し、ここには **作業時に必要な事実と落とし穴** をまとめる。

## 1. プロジェクト概要

あらゆるボードゲーム・カードゲーム・パズルを **Reducer パターン（純粋関数 `reduce(state, action) -> newState`）** で統一的に動かす汎用ゲームエンジン。
ルール（`GameRuleset`）とエンジン実行環境（`UniversalEngine`）を分離し、Undo/Redo・リプレイ・差分同期・AI 探索・強化学習を全ゲームに一律で提供する。

Bun ワークスペースのモノレポ:

| パス                         | 役割                                                                                                                                                                                                                                                                                                                   | 主要技術                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `packages/sdk`               | **SDK**: ゲーム（拡張機能）とエンジンの契約（`GameRuleset` / `GameDefinition` / `IGameEngine` / `Secret` / `IGameRNG`、実行時依存なし）と、画面の契約 `@engine/sdk/ui`（`GameBoardProps` / `useGameSession` / `defineSoundProfile` / `defineGameExtension`、Vue は optional peer）。雛形は `templates/game-extension/` | TypeScript                                          |
| `extensions/*`               | **ゲーム（拡張機能）**。1 ゲーム（3D 版などの派生を含む）= 1 パッケージ（`@engine/ext-<name>`）で、ルール（`rules/`）・画面（`ui/`）・AI 変換（`ai/`）・文言（`locales/`）・テストを持つ。書き方は [extensions/README.md](./extensions/README.md)                                                                      | TypeScript, Vue                                     |
| `packages/extension-host`    | 組み込みの拡張機能の一覧（`installed.ts`）と、ホストのレジストリ（`gameRegistry` / `aiTensorRegistry`）への登録。ビルド済みの拡張機能（バンドル）の読み込み（`bundle.ts`）と共有モジュールの窓口（`sharedModules.ts`）。アプリ・テストはレジストリをここから import する                                               | TypeScript                                          |
| `packages/extension-builder` | 拡張機能を実行時に読み込めるバンドル（manifest.json + ESM）にするビルダー `uge-ext`（`bun run ext:build <dir>`）                                                                                                                                                                                                       | TypeScript, Vite                                    |
| `packages/shared`            | コアエンジン（ゲームを 1 つも持たない）、AI（`ai/`）、gRPC proto（`network/`）。フロント・バックエンド双方から `@engine/shared/*` で import                                                                                                                                                                            | TypeScript                                          |
| `apps/backend`               | ゲームサーバー。HTTP (Express) + Socket.io + gRPC。セッション管理・永続化                                                                                                                                                                                                                                              | Bun, Express, Socket.io, @grpc/grpc-js, Redis/Mongo |
| `apps/frontend`              | クライアント。ブラウザ / Electron                                                                                                                                                                                                                                                                                      | Vue 3, Vite, Three.js, gRPC-web                     |
| `apps/ml`                    | 強化学習クライアント。gRPC `Reset`/`Step`/`Simulate` で自己対戦し DQN / AlphaZero 風を学習、モデルを保存。Colab ノートブック同梱                                                                                                                                                                                       | Python 3.10+, PyTorch, grpcio                       |
| `models/`                    | 学習済みモデルの保存先（`*.pt` は gitignore、メタ `.json` のみ追跡）                                                                                                                                                                                                                                                   | —                                                   |

## 2. セットアップとよく使うコマンド

前提: **Bun 1.3+**、[Task](https://taskfile.dev/)（推奨）、Docker（Redis/MongoDB を使う場合）、Python 3.10+（`apps/ml` のみ）。

```bash
bun install                         # 依存関係（ルートで実行。ワークスペース全体）
task up / task down                 # Redis + MongoDB を docker compose で起動/停止
task dev                            # インフラ起動 + proto 生成 + backend/frontend 同時起動
task rl                             # backend を RL_MODE=true（インメモリ、DB 不要）で起動 → gRPC 学習用
task proto                          # packages/shared/network/game.proto → TS 型を再生成
task ml:train / ml:train-shogi / ml:train-chess / ml:train-go / ml:train-az / ml:train-az-shogi / ml:train-az-chess / ml:train-az-go / ml:eval   # apps/ml の DQN 学習 / AlphaZero 学習（リバーシ / 将棋 / チェス / 囲碁）/ 評価（RL_MODE の backend が必要）
task ml:serve                       # 学習済みモデルを実対局の「gRPC External」席の相手として動かす（--checkpoint で指定）
task ml:test                        # apps/ml の単体テスト（pytest、サーバー不要）

bun run ext:build extensions/<name> --pack   # 拡張機能をバンドル + .ugex にする（.ugex を管理画面からアップロードするとゲームが増える）
bun run ext:dev extensions/<name>   # 開発サーバー（uge-ext dev。http://127.0.0.1:5170）: ホスト無しにブラウザで全席を切り替えて遊べる。保存するとビルドし直して同じ局面に戻る。ヘルプのプレビュー・効果音・ヒントも確かめられる
bun run sdk:build                   # SDK を公開用のパッケージ @takumi-mr/uge-sdk（GitHub Packages）にする → packages/sdk/dist/
bun run builder:build               # ビルダーを公開用のパッケージ @takumi-mr/uge-extension-builder にする → packages/extension-builder/dist/
bun run test                        # bun:test（packages/・apps/backend・extensions/）。パッケージ内で `bun test <pattern>` も可
bun run test:frontend               # vitest（apps/frontend: jsdom + @vue/test-utils）。`cd apps/frontend && bun run test:watch` で watch
cd apps/frontend && VITE_API_BASE_URL=http://127.0.0.1:3123 bun run build:electron --dir && bun run test:electron   # Electron のパッケージ版のスモークテスト（Node 22.18+）
bun run lint                        # eslint（error 0・warning 0 が基準。`any` は使わず、型を消す境界では `as unknown as X` と理由コメント）
bun run type-check                  # vue-tsc --noEmit（ルート tsconfig で apps/** と packages/** を tsconfig.base.json の厳しさで検査）
bun x prettier --check .            # フォーマット
```

個別起動: `cd apps/backend && bun dev`（`bun --watch server.ts`, HTTP :3000 / gRPC :50051）、`cd apps/frontend && bun dev`（Vite）。
環境変数: `REDIS_URL`, `MONGO_URL`, `JWT_SECRET`（**本番では必須**。未設定だと起動を拒否。開発では警告つきで開発用の値）, `JWT_EXPIRES_IN`（既定 24h）, `AUTH_RATE_LIMIT`（ログイン / 登録の IP ごとの回数/分、既定 10）, `TRUST_PROXY`（プロキシの後ろで `req.ip` を正しく取る。Express の書式）, `BOT_PRESENCE_TTL_MS` / `BOT_OFFLINE_GRACE_MS` / `BOTS_PER_USER_LIMIT`（登録済みボット）, `AI_THINK_TIME_MS`（minimax / mcts の 1 手あたりの思考時間、既定 2000ms）, `HINT_THINK_TIME_MS` / `HINT_RATE_LIMIT`（対局画面のヒント。既定 1000ms / 1 ユーザー 10 回/分）, `ASYNC_ROOM_TIMEOUT_MS`（非同期対局の部屋を、開始前・終局後に誰も居ないまま残す時間。既定 7 日）, `EXTENSIONS_DIR`（ビルド済みの拡張機能の置き場所、既定 `<リポジトリ>/installed-extensions`）, `ADMIN_USERS`（初期の管理者のユーザー名、カンマ区切り。拡張機能のインストール・無効化。管理者は `/admin/users` から他のユーザーを管理者に任命でき、記録はユーザーの `admin`。`ADMIN_USERS` の管理者は画面から外せない。判定は `auth/admin.ts` の `isAdmin`）, `EXTENSION_MAX_BYTES` / `EXTENSIONS_CACHE_DIR` / `EXTENSION_CONFORMANCE_TIMEOUT_MS`, `PORT`, `GRPC_PORT`, `RL_MODE`（`.env` を Task が読み込む。`docker compose` も同じ `.env` から `JWT_SECRET` を取り、未設定なら起動しない）。

## 3. アーキテクチャの要点（コードを触る前に知っておくこと）

### GameRuleset（`packages/sdk/GameRules.ts`）

新しいゲーム = `GameRuleset<TState, TAction, TOptions>` の実装。エンジンとの契約（`GameRuleset` / `GameDefinition` / `Secret` / `IGameRNG` / `requireRng` / `IGameEngine`）は **`@engine/sdk`**（`packages/sdk`、[README](./packages/sdk/README.md)）にまとめてあり、`import { ... } from "@engine/sdk"` で使う。ゲームはエンジンの拡張機能（`extensions/<name>/`、`@engine/ext-<name>`）で、拡張機能は `@engine/sdk` とホストが提供する共有依存（vue / vue-i18n / vuetify / three）だけに依存し、`@engine/shared` などのエンジン実装・サーバー・ホストの画面を import しない（eslint の `no-restricted-imports` で強制。テストは除く。例外はない）。画面がローカルでエンジンを動かしたいとき（CyberStrike のクライアント側予測）は、ホストが `useGameHost().createLocalEngine(ruleset)`（`@engine/sdk/ui`）で渡し、`@engine/sdk/prediction` の `PredictiveEngine` に入れて使う。逆にホスト（apps / shared）も特定のゲームを import せず、`@engine/extension-host` の `gameRegistry` から引く。SDK 自身も他ワークスペースに依存しない。**ルールにはバージョンがある**（`GameDefinition.version`、semver）: 部屋（`SessionRecord.rulesVersion`）とリプレイ記録（`GameRecord.gameType` / `rulesVersion`）に作成時のバージョンが残る。**レジストリは 1 つのゲームに複数のバージョンの定義を持て**（拡張機能の更新。`gameRegistry.register(def, { allowVersions })`）、新しい部屋・一覧は現行（`getDefinition`）、作成済みの部屋・リプレイは記録のバージョンを動かせる定義（`resolveDefinition`: ちょうど同じ版 → メジャーが同じ現行 → メジャーが同じ最新）を使う（`sessionDefinition(session)`・`ensureSession`・`GET /replays/:id`・リプレイ画面・AI ワーカー・gRPC のテンソルアダプタ）。動かせる版が無い部屋は復元せず、リプレイは 409（記録の無い古いデータは `1.0.0` 扱い）。状態・アクションの形や遷移を変えたらメジャーを上げる。シグネチャの要点:

```ts
getInitialState(options?, rng?) => TState
isValidAction(state, action) => boolean
reduce(state, action, rng?) => TState          // 純粋関数。state は dev/test では deepFreeze される
checkWinCondition(state) => GameResult          // { isFinished, winnerIds?, message? }。状態だけから判定する（status を見ない。終局後の状態でも勝者の記録・レーティングのために呼ばれる。適合性テスト finishedResult）
getLegalActions(state, playerId) => TAction[]   // AI・RL 用。必須
applyWinResult?, getTimeoutAction?              // 任意
```

- `BaseGameState` は `status: "WAITING" | "PLAYING" | "FINISHED"`, `players` (`{ "1": userId, "-1": userId }` のようなスロット→ID), `activePlayers`, `version`, `hash` を持つ。
- **着席と開始はエンジンの組み込みアクション** `JOIN` / `START` で行う（`UniversalEngine.dispatch`）。`JOIN {playerId, slot?}` は `state.players` の空席に着席させ（ルールセットが JOIN を受け付ければその reduce も走る）、`START` はルールセットが START を持たなければ `status = "PLAYING"` にして合法手を持つプレイヤーを `activePlayers` にする。どちらも `history` / `version` に記録されるので、リプレイは着席から再現できる。`dispatch` は `TAction | BuiltinAction`（`@engine/sdk`）を受け付けるので、`{ type: "JOIN", playerId }` をキャストなしで渡せる。**対局中（`PLAYING`）の空席への `JOIN` は、ルールセットが JOIN を受け付ける場合（CyberStrike の CPU 交代）だけ通る**（途中参加の禁止。初期状態から PLAYING で誰も座っていないパズルへの最初の着席は通る）。離席も組み込みアクション `LEAVE {playerId, timestamp?}` で行う: 開始前・終局後は席を空けるだけ、**対局中は敗北扱い**（ルールセットの `LEAVE` → `RESIGN` → 強制終了 `status = "FINISHED"` の順に解決。席は空けない）。サーバー（`join-game` / `leave-game` / `POST /game/:id/leave`、gRPC `Reset`）は必ず `dispatch` 経由で行い、`state.players[...] = ...` や `state.status = ...` を直接書かない。`isValidAction` は通常 `status !== "PLAYING"` なら false を返すため、ルールセットの単体テストでは `state.status = "PLAYING"; state.players = {...}` を手で設定する。
- パス処理（リバーシ等）は `reduce` 内で完結させる。手番プレイヤーには必ず合法手がある状態を返す。
- **テストの道具 `createTestMatch`**（`@engine/extension-builder/testing`、公開名 `@takumi-mr/uge-extension-builder/testing`）: 同梱のエンジンでルールセットを動かし、サーバーの `dispatchAction` と同じ経路（着席の確認 → `actionSchema` → `isValidAction` → 拒否の理由）で `act` / `tryAct` する。`view(viewer)`（マスク）・`timeout()`（対局の時計）・`playRandom()`・`verifyReplay()`。状態は凍結される。エンジンを使うので SDK ではなくビルダーに置いている。
- **`ownsStart`**（`GameRuleset`）: true なら、ルールセットが受け付けない START をエンジンが組み込みで開始しない（開始時に手番を準備するルールセットが、準備されないまま `PLAYING` にならないように。`defineFlowRuleset` は常に true）。
- **ヘルパーのレシピ**: 「全員が同時に伏せて選び、そろったら開く」は `packages/extension-builder/recipes/sealedPicks.ts`。SDK の npm 版 README（`packages/sdk/README.npm.md`）に同じコードを載せていて、`sealedPicks.test.ts` が README のコードとファイルの一致・適合性テスト・対局を確かめる（レシピを変えたら README も直す）。
- **`defineFlowRuleset` の設定は呼んだ時点で検査される**（`validateFlowConfig` → `FlowConfigError`。存在しないフェーズ名・関数でない `apply`・不正な `turn`・進めないフェーズ）。適合性テストは `start`（`GameDefinition.minPlayers` の人数で開始できるか）と、決定化があれば `determinizer`（合法手が同じ・マスクし直すと元に戻る・`reduce` が動く）も確かめ、隠し情報があって `determinizer` が無いゲームには `notes`（`NO_DETERMINIZER`）を付ける。
- **ターン・フェーズのヘルパー `defineFlowRuleset`**（`@engine/sdk`、`packages/sdk/flow.ts`。boardgame.io の turn / phases 相当）: 手ごとの `isValid` / `apply` / `enumerate` と、フェーズ（`moves` / `turn` / `endIf` / `next`）・手番（`order: TurnOrder.DEFAULT | RESET | ONCE`、`active: "current" | "all" | "others"`、`maxMoves`、`skip`）の設定から普通の `GameRuleset` を作る。状態の `flow` に手番の情報が入り、開始（組み込み START）と `activePlayers` はヘルパーが扱う。手の中では `ctx.events.endTurn()` / `endPhase()` / `setPhase(name)`。今あるゲームは使っていない（移すなら状態の形が変わるのでメジャーを上げる）。書き方は [packages/sdk/README.md](./packages/sdk/README.md)。
- **部屋の持ち時間 `turnClock`**（`BaseGameState.turnClock`、エンジンが管理）: 部屋作成時に `UniversalEngineOptions.turnClock`（`limitMs` / `async`）を渡すと、エンジンが手番に新しいプレイヤーが加わるたびに `deadline = timestamp + limitMs` を引き直す。締切はルールセットの `turnDeadline` と早い方で、読む側は `effectiveDeadline(state)`（`@engine/sdk`）を使う（`state.turnDeadline` を直接読まない）。**非同期対局**（1 手 N 日。部屋作成の共通キー `asyncTurnDays`）は [apps/backend/README.md](./apps/backend/README.md) の「非同期対局」。
- **クライアント由来のアクションは `SocketGameServer.dispatchAction` が `engine.validateClientAction`（`@engine/sdk` の `validateClientAction`）で検証してから適用する**: 構造の検査（プレーンな JSON オブジェクト・`__proto__` 等の禁止・16KB / 深さ 8 の上限・`playerId` / `timestamp` の剥奪）＋ルールセットの `actionSchema`（zod、あれば）。通った値（未知のキーを落としたもの）が履歴・リプレイに残る。着席していないユーザーの着手も `dispatchAction` が落とす（席のあるゲームのみ）ので、ルールセットは playerId が着席済みである前提で書いてよい。AI の着手も同じ経路なので、`getLegalActions` がスキーマに合わない手を返すと指せなくなる。`actionSchema` は optional で、スキーマの出力は `ClientActionShape<TAction>`（`playerId` / `timestamp` を除いた形）に代入できればよい。**状態に依存するスキーマは `(state) => schema` の関数で書ける**（メタ系: `subAction` は `extensions/decathlon/rules/subGameSchema.ts` の `delegateSubAction` で `state.subGames[subGameId]` のサブゲームの `actionSchema` へ再帰的に委譲する。MahjongMatch はサブゲームが固定なので `MahjongActionSchema` を静的に埋め込む）。このため検証は `dispatchAction` のロック内で最新化した後に行う。**登録済みの全ルールセットが `actionSchema` を持ち、`actionSchema.test.ts` がそれを強制する**（新しいゲームを追加したら必ず書く）。
- 適合性テストの報告（`ConformanceReport.visibility`、`conformance/visibility.ts`）には、状態のどの項目が平文で全員に届き、どれが `Secret` で誰に見えるかの一覧が付く（`uge-ext check` の出力・開発サーバーの画面。失敗にはしない）。
- 秘匿情報は `Secret<T>` / `createSecret()` で宣言し、`engine.getMaskedState(playerId)` に任せる（`maskState` は deprecated）。**`Secret` で包んでいない項目は観戦者を含む全員に平文で届く**（手札・山札・正解などは必ず包む）。サーバーシード `prngSecret` は `getMaskedState` が常に取り除く（`prngConfig` のハッシュ・`clientSeed`・`nonce` は公開）。
- 乱数は `IGameRNG` 経由のみ。**エンジンは常に RNG を渡す**（シード未指定でも自動生成し `prngConfig` / `prngSecret` に記録するので、あらゆる対局が再現可能）。ルールセットでは `requireRng(rng)`（`@engine/sdk`）で受け取り、`Math.random` へのフォールバックは書かない — `packages/shared/__tests__/conformance/determinism.test.ts` がインストール済みの全ゲームで `Math.random` 呼び出しを検出して落とす。ルールセットを直接呼ぶテストでは `testing/withTestRng.ts` でラップする。ID 生成も乱数に頼らない（`nextBlockId` のように既存キーから決定論的に採番する）。

### ヘルプ（ルール説明・図解・チュートリアル・用語集・ヒント・拒否の理由）

- 契約は `@engine/sdk/ui/help`（`ui.help`: `diagrams` / `tutorials` / `roomRules` / `hints` / `icons`）と、文言 `games.<type>.{tabs, glossary, tutorials, roomRules, rejections}`。本文は Markdown のサブセット（`@engine/sdk/ui/helpMarkdown`。HTML を解釈しない構文木を `components/help/HelpMarkdown.ts` が描く）。ヘルプの文言は vue-i18n の `t()` を通さず、`help/helpMessages.ts` が生の文字列を読む（`|` や `{}` を含むため）。書き方は [extensions/README.md](./extensions/README.md) の「ヘルプの書き方」。
- 図解・チュートリアルの局面は `packages/shared/help/helpScenes.ts`（固定シードの `UniversalEngine` で `ctx.start()` → 作者が書き換え → 閲覧者 `"you"` 視点でマスク。`TutorialRunner` がルールセットで手を検証・適用）。フロントのヘルプ（`components/help/`）と適合性テストが同じ実装を使う。
- `packages/shared/__tests__/conformance/help.test.ts`（`conformance/helpConformance.ts`。`uge-ext check` も同じ）が全ゲームのヘルプを検査する: en と各ロケールで章・用語・部屋のルールがそろう、`::board` / `[[用語]]` の参照先がある、図解のヒントが合法、チュートリアルを最後まで遊べる。**ロケールで章を増やしたら en にも足す**。
- **拒否の理由**: ルールセットの任意の `explainInvalidAction(state, action) => { code, params? } | undefined`。サーバーは `dispatchActionWithReason` で拒否したとき本人にだけ `action-rejected` を返す（理由が無ければ共通の `NOT_YOUR_TURN` など）。state はマスク前なので、本人に見えない情報を理由に入れない。
- **ヒント**: `ui.help.hints: true` のゲームで、人間の相手がいない対局の手番のプレイヤーだけが `request-hint` できる（`apps/backend/help/hints.ts`。Worker の MCTS、`getAiView` で見える情報だけ）。盤面は `GameBoardProps.hint` を `useGameSession` の `hint` / `isHint` で描く（`defineVueBoard` は hint があるときだけ props に渡す）。

### ビルド済みの拡張機能（バンドル）

SDK はリポジトリの外の作者には **`@takumi-mr/uge-sdk`**（GitHub Packages、MIT。`bun run sdk:build` → `packages/sdk/dist/`）として配る。ワークスペースの中の名前は `@engine/sdk` のまま。公開エントリは `SDK_PUBLIC_ENTRIES`（`SHARED_MODULE_IDS` の SDK 分）だけで、ビルダーは公開名の import を `@engine/sdk/...` に直す（`toSharedModuleId`）。**SDK に公開エントリを足す・契約を変えるときは `package.json` の version と `SDK_VERSION` を一緒に上げ、`packages/sdk/CHANGELOG.md` に節を足す**（0.x はマイナーが破壊的変更。`changelog.test.ts` が今の版の節があるかを確かめる。ビルダーも同じく `packages/extension-builder/CHANGELOG.md`）。詳細は [packages/sdk/README.md](./packages/sdk/README.md) の「配布」。

ビルダーは **`@takumi-mr/uge-extension-builder`**（`uge-ext init / build / check / pack`。`bun run builder:build`）として配る。ワークスペースのコード（SDK・エンジン・適合性テスト）を 1 本に同梱するので、**ビルダーはホスト（`@engine/extension-host`）を import しない**（バンドルの読み込み・検査は `@engine/sdk/extension/loader`、共有モジュールの窓口は `@engine/sdk/extension/sharedModules`、ビルダーが渡す中身は `packages/extension-builder/sharedModules.ts`）。manifest の `sdk` は作者のプロジェクトの SDK の版（`sdkVersion.ts`）。詳細は [packages/extension-builder/README.md](./packages/extension-builder/README.md) の「配布」。

**`examples/connect-four/`** と **`examples/bid-and-pick/`** は公開版の SDK とビルダーだけで作ったサンプル（四目並べ / ターン・フェーズのヘルパー `defineFlowRuleset` で書いたカードゲーム「せり取り」）。**ワークスペースに入っておらず**（`bun install` の対象外）、npm で GitHub Packages から `@takumi-mr/*` を入れる（`GITHUB_TOKEN` が要る）。CI は `.github/workflows/examples.yml` が外部の作者と同じ手順（`npm ci` → `npm test` → `npm run typecheck` → `npm run check` → `npm run build`）で回す: サンプルを変える PR・main への push は lockfile のまま、SDK / ビルダーの公開の後・毎日・手動では依存を範囲内の最新に上げてから。新しいサンプルを足したら matrix に足す。ルートの eslint / prettier は対象にする。

ゲームはワークスペースの組み込み（`installed.ts`）に加えて、**ビルド済みのバンドルを実行時に足せる**（[packages/extension-builder/README.md](./packages/extension-builder/README.md)）。

- `bun run ext:build <dir>` が `manifest.json` + ブラウザ向け `index.js` + サーバー向け `server/index.js` を作る（形式は `@engine/sdk/extension/bundle`）。ルールはサーバーが正本なので、サーバーは Node 向けに解決した `server/` を読む。
- SDK・vue・vue-i18n・vuetify・three・zod はバンドルに含めず、ホストが `globalThis.__UGE_SHARED__`（`@engine/sdk/extension/sharedModules` の `installSharedModules`。ホストが渡す中身は `@engine/extension-host/sharedModules` の `coreSharedModules`）で渡す。バックエンドは Vue を渡さないので、**エントリ（index.ts）のトップレベルで Vue を import しない**（盤面は `vueBoard(() => import(...))` の遅延チャンクへ）。SDK は公開エントリ（`SHARED_MODULE_IDS`）だけを import する。
- **管理画面からのインストール**: 管理者（`ADMIN_USERS` と画面で任命したユーザー）が `.ugex`（`bun run ext:build <dir> --pack`）を `/admin/extensions` からアップロードすると、検査（`apps/backend/extensions/archive.ts`）→ 適合性テスト（`@engine/shared/conformance/gameConformance.ts` を Bun の Web Worker で制限時間つき）→ ストア（`extensionRepo`）に保存 → 登録 → `uge:extensions-changed` で他のインスタンスへ。他のインスタンスは `syncStoredBundles` / `ensureGameType`（`ensureSession`・部屋作成で呼ぶ）で追いつく。無効化は一覧から隠して新しい部屋を作らせないだけ（`isGameTypeCreatable`）。**同じ id の新しい版をアップロードすると更新**（現行になり、古い版は作成済みの部屋・リプレイのために読み込んだまま。`PATCH /extensions/admin { id, activeVersion }` で戻せる。古い版のアップロードは 409 `VERSION_NOT_NEWER`）。ストアは版ごとの `extensions` と拡張機能ごとの状態 `extension_states`（有効・現行の版）。フロントは部屋に入ると `room-info`（`rulesVersion`）を受け取り、`GameBoardHost` の `rulesVersion` で現行でない版のバンドルも読み込む（`ensureRemoteGameVersion`）。
- 手で置く場合は `EXTENSIONS_DIR`（起動時に読む）。`GET /extensions`（認証なし）と `/extensions/files/...` で配り、フロントは起動時（`main.ts`）・ゲーム一覧を開いたとき・知らないゲームの URL を開いたとき（ルーターのガード）に読み込む（`src/extensionBundles/`）。
- AI ワーカーはストアに触らない（`bundleLoader.ts` だけを使い、管理画面からのゲームは要求の `bundleRoot` から読む）。テストで `worker_threads` はプロセス全体にモックされることがある（`WorkerAIPlayer.test.ts`）ので、適合性テストの Worker は Bun のグローバルの `Worker` を使う。
- 登録は後から起きるので、ゲーム一覧を使う側は `listExtensions()` / `onExtensionRegistered()`（`@engine/extension-host`）で追従する。フロントの `getGameCatalog()` / `getGameUI()` は登録のたびに作り直す（モジュールの初期化時に一覧を固定しない）。

### エンジンとサーバー

- `UniversalEngine`（`IGameEngine` の実装）の `dispatch(action)` = clone → 組み込み JOIN 着席 → validate → freeze → reduce（不正なら組み込み START のみ）→ RNG 設定の引き継ぎ → checkWinCondition（`WAITING` 中は評価しない）→ version++ → hash。
- **バックエンドはステートレス**（複数インスタンス前提。詳細は [apps/backend/README.md](./apps/backend/README.md)）。真実の状態はリポジトリの `SessionRecord { type, state, bots }`、`apps/backend/store/sessionStore.ts` の `sessions` Map はインスタンスごとのキャッシュ。
  - 着手は必ず `session.server.dispatchAction(playerId, action)`（ロック → ストアより古ければ再読込 → dispatch → 保存 → 配信）。`handleAction` は無効化してある。**`dispatchAction` は `engine.dispatch(action, { builtin: false })` で呼ぶ**ので、組み込みの JOIN 着席・START のフォールバック・TIMEOUT は効かず、ルールセットの `isValidAction` が受け付けるものだけが適用される（クライアントが人数の足りない部屋を開始させたり途中の空席に座ったりできない）。サーバー内部の締切処理だけが `dispatchAction(playerId, { type: "TIMEOUT" }, { internal: true })` で組み込みを有効にする。
  - **部屋作成時の `options` は `apps/backend/gameOptions.ts` の `sanitizeCreateOptions` を通してからエンジンに渡す**（Socket.io `request-create-game` / gRPC `CreateGame`）。許可リスト方式で、共通キー（`clientSeed` / `playersConfig` / `addAi` / 非同期対局の `asyncTurnDays`）とゲームごとに登録したキーだけを型・範囲を確かめて通し、`serverSeed` / `autoHash` などのエンジン予約キー（`ENGINE_RESERVED_OPTION_KEYS`）や `playerIds` / `initialScores` のように席・点数を決めるキーは捨てる。ゲームごとのキーは拡張機能の `GameDefinition.createOptions`（キーごとの検証関数。`integerOption` などは `@engine/sdk`）とキーをまたぐ制約の `refineCreateOptions` に書き、書かないとクライアントから届かない。**部品で書いた項目は部屋作成画面（`RoomListView` の `CreateOptionsForm`）に入力欄が出る**（既定値は部品の `default`。ルールセットの既定と一致することを適合性テスト `createOptionDefaults` が確かめる。文言は `games.<type>.options.<key>.label`、画面に出さないものは `hidden: true`。書き方は [extensions/README.md](./extensions/README.md) の「ルールの設定の書き方」）。検証は SDK の `applyCreateOptionsSchema` をサーバーと画面で共有する。部屋作成には 1 ユーザーあたりのレート制限（`rateLimiter.ts` の `createGameLimiter`、既定 20 回/分・インスタンスローカル）と `options` のサイズ上限（既定 16 KiB。`config.ts` の `CREATE_GAME_*`）があり、gRPC `CreateGame` は RL_MODE ではレート制限を受けない。`gameId` は `crypto.randomUUID()`（推測不能）。
  - エンジンを直接進める処理（JOIN / START / 離席、gRPC `Reset`）は `withSession(gameId, async (session) => { ...; await session.server.commit(); })` の中で行う。ロック外で `engine.dispatch` して保存しないと、別インスタンスの更新を上書きする。
  - セッションの取得は `ensureSession(gameId)`（なければストアから復元。`sessions.get` を直接使わない）。削除は `destroySession`。
  - 配信は `commit()` → `broadcastState()`（ローカルソケット + gRPC ストリーム + `serverSideEmit("uge:state-changed")`）。他インスタンスは `onRemoteStateChanged` で自分のクライアントに配り直す。AI の手番は対局を進めたインスタンスだけが起動する。
  - **配信ペイロードには「その更新を生んだアクション」が同梱される**（`dispatchAction` → `commit(action)` 経由のみ。`state-update` の第 2 引数 `{ action }` / `state-patch` の `action`、クラスタイベントにも載る。型は `StateUpdateMeta`）。フロントの効果音・演出の判定に使う。**部屋の全員（観戦者含む）に届く**ので、秘密の入札・同時選択・人狼の夜行動のようにアクション自体に他人へ見せてはいけない項目があるゲームは、ルールセットに `maskAction(state, action, viewerId)` を実装して閲覧者ごとに落とす（`engine.getMaskedAction`。行動した本人にはそのまま届き、`null` を返せば配信しない。サブゲームを持つルールセットは種目側の `maskAction` に委ねる）。`packages/shared/__tests__/maskAction.test.ts` 参照。JOIN / START / 離席・再同期には付かない。
  - **リプレイ記録（`GET /replays/:gameId`）は終局するまで返さない**（`finalServerSeed` の有無で判定）。記録は対局中も追記されるが、初期状態と全アクションを生のまま持つため。観戦はリプレイではなく Socket.io の観戦（`join-game` の `asSpectator`）で行う。
  - チャットは `apps/backend/chat.ts` の `deliverChat` に集約してある（Socket.io `send-chat` / gRPC `SendChat` で同じ判定）。`private` はプレイヤーだけが送れ、宛先指定なら送信者と宛先だけ、未指定ならプレイヤー全員（`:players` ルーム / プレイヤーの gRPC ストリーム）に届く。
  - Socket.IO の在室判定は `io.in(room).fetchSockets()`（クラスタ全体）、自分のソケットだけなら `io.local`（`network/io.ts` の `countRoomSockets` / `fetchLocalSockets`）。`io.sockets.adapter.rooms` はローカルしか見えないので使わない。
- **認証はアカウント（ID / パスワード）制**（`apps/backend/auth/`、[apps/backend/README.md](./apps/backend/README.md) の「認証」）。`POST /auth/register` / `POST /auth/login` が JWT を返し、HTTP（`/auth/*` 以外は全部 `requireAuth` → `authedUserId(res)`。`GET /rooms` / `GET /rooms/:gameType` だけは `requireAuthOrRlAnonymous` で **`RL_MODE=true` のときトークンなしも通る**）・Socket.io（`handshake.auth.token`）・gRPC（`authorization` メタデータ。**トークンなしは `RL_MODE=true` のときだけ `anonymous` として通り、それ以外は `WaitForTurn` / `SubmitTurn` を含む全 RPC が `UNAUTHENTICATED`**。Python 側は `uge_rl/auth.py` の `login` + `GrpcGameEnv(token=...)`）はすべて `auth/token.ts` の `verifyUserToken` で検証する（`jsonwebtoken` を直接呼ばない）。**JWT の `userId` はユーザー名**で、対局の席 ID・チャットの送信者にそのまま使われる（英数字と `_` 3〜20 文字、大文字小文字を無視して一意）。ユーザーは MongoDB `users`（テスト / RL_MODE では `InMemoryUserRepository`。テストでは `userRepo` を `InMemoryUserRepository` に絞って `clear()` する）。パスワードは `Bun.password`（argon2id）。OAuth を足すときはユーザーの `identities` とリポジトリの `findByIdentity` / `linkIdentity` を使い、`auth/service.ts` に `issueSession` を返す関数を足す。
- リポジトリは `useInMemoryStore()`（`RL_MODE=true` または `NODE_ENV=test`）で `InMemoryDummyRepository`、それ以外は `HybridGameRepository`（Redis + MongoDB）+ Socket.IO Redis アダプタ。**インメモリ実装もロック・クリーンアップ予約・一覧を同じ契約で実装しているので、テストは repo をモックせずそのまま使う**（テストごとに `listSessions` → `deleteSession` で掃除する）。
- 空室は 5 分で自動削除される（`scheduleRoomCleanup` → Redis ZSET に予約、各インスタンスの `startCleanupSweeper` が 15 秒ごとに回収）。長時間セッションを扱う処理は `clearRoomCleanup` / 再スケジュールを忘れない。

### AI と強化学習

- **AI は 2 段**: 内蔵の探索 AI（Random / MCTS / ISMCTS / Minimax）は「何もしなくてもどのゲームにも対戦相手とヒントが付くこと」が目的で、速さと強さは目標にしない（チェス・囲碁・将棋ではロールアウトが 100 手で終局まで届かず、ほぼランダムになるのは分かっている限界）。強さは外部の AI（gRPC ボット・`apps/ml` の AlphaZero / DQN）の役割。内蔵の AI を強くする変更より、外部の AI で補う方を選ぶ。詳細は [packages/shared/ai/README.md](./packages/shared/ai/README.md) の「位置づけ」。
- `packages/shared/ai/AIPlayer/`: `IAIPlayer` 実装（Random, Minimax, MCTS, ISMCTS, GrpcBot, LLM）。Minimax / MCTS / ISMCTS はどのルールセットでも動く（探索中の `reduce` に探索用の乱数を渡す、勝敗は `winnerIds`、手番は `activePlayers` のうち合法手を持つ人、`timeLimitMs` で打ち切り。`ai/searchUtils.ts`）。**MCTS / ISMCTS は共通の開ループの木（`ai/searchTree.ts`）**: 反復ごとにルートから手を適用し直す（ルールの乱数を引き直す）。**同時手番（合法手を持つ人が複数）では全員が互いの手を見ずに選ぶ**（decoupled UCT）。Minimax / PIMC は同時手番を順に進める近似のまま。方針と回帰テストは [packages/shared/ai/README.md](./packages/shared/ai/README.md) と `AIPlayer/simultaneous.test.ts`。**AI には見える情報だけを渡す**: 見えない情報がある局面ではその AI 視点でマスクした状態を渡し（`SocketGameServer.getAiView`）、探索は拡張機能の `GameDefinition.determinizer` で埋めて読む（mcts → ISMCTS、minimax → PIMC。決定化の無いゲームは合法手からランダム。`ai/createSearchPlayer.ts`）。決定化は `packages/shared/__tests__/conformance/determinizer.test.ts` が検証する。
- テンソルアダプタ: ゲーム状態 ⇄ テンソル/行動 ID 変換（`IAITensorAdapter`、`@engine/sdk`）。拡張機能の `ai/<Name>TensorAdapter.ts` に実装し、`GameDefinition.tensorAdapter` に付けると `@engine/extension-host` が `aiTensorRegistry` に登録する。**登録がないゲームは gRPC `Reset`/`Step` が `UNIMPLEMENTED`** を返す。現在登録済み: `reversi`（64 要素・自分=+1/相手=-1、actionId = `y*size+x`）、`shogi`（95 要素 = 自分視点の盤 81 + 持ち駒 7×2、actionId = 移動先マス × 27 + 種別、2187 通り）、`chess`（71 要素 = 自分視点の盤 64（黒は上下反転）+ キャスリング権 4 + アンパッサン 1 + 50 手カウンタ 1 + 同形回数 1、actionId = 移動先マス × 28 + 種別、1792 通り）、`go`（2N + 2 要素 = 自分視点の盤 N + 直前の盤 N + 連続パス数 1 + 自分視点のコミ 1。N = 盤のサイズ²。actionId = 打つ点の index、N がパス。19 路なら 724 / 362）。詳細は [apps/ml/README.md](./apps/ml/README.md)。観測次元 ≠ 行動数のゲームは Python 側 `games.py` の `GameSpec` に `n_actions` を書く。
- gRPC RL API（`packages/shared/network/game.proto`, 実装 `apps/backend/grpc-server.ts`）は **`RL_MODE=true` のときだけ有効**（それ以外は `PERMISSION_DENIED`）。無認証でセッションを操作し、マスクなしの状態を返すため本番で有効にしない。契約:
  - `Reset(game_id, player_ids?)`: 全席着席 + `PLAYING` 化。`active_players[0]` 視点の観測を返す。
  - `Step(game_id, player_id, action_id)`: 観測・合法手は **次に行動するプレイヤー視点**、`reward` は手を指した `player_id` 視点（勝 1 / 負 -1 / 引分 0.5、終局時のみ）。`Reset`/`Step` は完全な局面 `state_json` も返す。
  - `Simulate(game_type, state_json, player_id, action_id)` / `BatchSimulate(items)`: **セッションに触れないステートレスな 1 手適用**（木探索用）。失敗は gRPC エラーではなく `error` フィールドで返す。サーバーはゲームタイプごとに使い回す `UniversalEngine` に `loadState` → `dispatch` するだけなので、RNG や終局処理は通常対局と同じ挙動。ローカル計測: unary ≈ 1,500 sims/s、`BatchSimulate` x64 ≈ 10,000 sims/s（`apps/ml/scripts/bench_simulate.py`）。
  - E2E テスト: `apps/backend/grpc-rl.test.ts`。
- **登録済みボット（`apps/backend/bots/`、[apps/backend/README.md](./apps/backend/README.md) の「登録済みボット」）**: `POST /bots` で登録するとボットトークン（`ugeb_...`、1 回だけ返す）が発行され、gRPC `ServeBot` ストリームを開いている間オンライン扱い。部屋作成時は `playersConfig` に `"bot:<uuid>"` を入れる（`resolveBotForSeat` で公開範囲・対応ゲーム・オンラインを確認してから着席。席は `BotSpec.botId` 付きの `grpc_bot`）。`botId` のある席は**そのボットのトークンでしか `WaitForTurn` / `SubmitTurn` できない**。ボットトークンはボット用 RPC 専用（ユーザー用 RPC は `PERMISSION_DENIED`）。ストリームが切れると `BOT_OFFLINE_GRACE_MS`（既定 60 秒）後に `startBotForfeitSweeper` が着席中の全部屋で `LEAVE`（対局中なら敗北）。ゲームタイプはテンソルアダプタのあるものだけ登録できる。テストでは `botRepo` を `InMemoryBotRepository` に絞って `clear()` する。Python 側は `serve.py --bot-token`（`UGE_BOT_TOKEN`）。
- **実対局のボット（`grpc_bot`）**: 部屋作成時に `playersConfig` で `grpc_bot` を指定すると `GrpcBotPlayer` が着席し、手番が来るたびに `WaitForTurn` ストリーム（`state_tensor` / `legal_action_ids` / `state_json`）へ通知、外部プロセスが `SubmitTurn(action_id)` で指す（これらは RL_MODE でなくても使える）。`state_json` は **ボット視点でマスクした局面**（`engine.getMaskedState(botId)`。他のプレイヤーへの配信と同じ条件）で、観測テンソル・合法手はマスク前の状態から計算する（`botFactory.ts` の `encodeBotTurn`）。`WaitForTurn` / `SubmitTurn` は RL_MODE 以外では認証必須。登録済みボットの席（`BotSpec.botId` あり）はそのボットのトークンでしか操作できず、`botId` のない gRPC External 席は認証済みなら誰でも操作できる（部屋の作成者がそう選んだ席）。`WaitForTurn` は接続時点で既にボットの手番なら、その手番を改めて送る（ボットが後から接続しても止まらない）。`GET /rooms/:gameType`（要ログイン。RL_MODE ではトークンなしも通る）の各部屋には `bots: BotSpec[]` が入るので、外部ボットはそこから自分の席（`playerId`）を見つける。Python 側の実装は `apps/ml/uge_rl/serve.py`（`task ml:serve`。通常モードのバックエンドには `--username/--password` か `UGE_USERNAME` / `UGE_PASSWORD` でボット用アカウントを渡す）。
- Python 側（`apps/ml/uge_rl/`）: `GrpcGameEnv` の上に **DQN**（`dqn.py` / `train.py`）と **AlphaZero 風**（`mcts.py` / `az_agent.py` / `train_az.py`。探索は `BatchSimulate`、Python はルールを持たない）。どちらも `select_action(obs, legal, state_json, player_id, env)` を実装し、`checkpoint.py` が `meta.format` で判別して復元する。MCTS の符号規約は `mcts.py` 冒頭のコメントと `tests/test_mcts.py` を正とする。1 局が終わらない・長引くゲーム（将棋・チェス・囲碁）は `--max-moves` で引き分け打ち切り。詳細は [apps/ml/README.md](./apps/ml/README.md)。

## 4. 変更手順のレシピ

### 新しいゲームを追加する

拡張機能として `extensions/<name>/` に 1 パッケージ作る（雛形は [packages/sdk/templates/game-extension/](./packages/sdk/templates/game-extension/README.md)、既存の例は `extensions/tictactoe/`）。詳しくは [extensions/README.md](./extensions/README.md)。

1. `extensions/<name>/package.json`（`"name": "@engine/ext-<name>"`、`main: "index.ts"`、`peerDependencies` に `@engine/sdk` と使う共有依存、`dependencies` に zod など）。**Bun の isolated install なので、import する外部パッケージは必ず宣言する**（宣言しないと解決できない）。
2. `rules/<Name>Ruleset.ts` を実装（[extensions/README.md](./extensions/README.md) のベストプラクティス: アクションディスパッチャ、フェーズ分割、`Secret<T>`）。**`actionSchema`（zod）を必ず書く**: クライアント由来のアクションはサーバーがこれで型・必須項目・値の範囲を検証してから `isValidAction` に渡す（`z.discriminatedUnion("type", [...])`。`playerId` / `timestamp` は含めない。`packages/shared/__tests__/conformance/actionSchema.test.ts` がインストール済みの全ゲームで `getLegalActions` の全手がスキーマを通ることを検証する）。テストは `rules/<Name>Ruleset.test.ts`（bun:test）。
3. 画面（盤面）の契約は**フレームワーク非依存**の `GameBoard`（`mount(el, { props, send, host, integrations }) → { update(props), unmount() }`、`@engine/sdk/ui/board`）。ホストの `GameBoardHost.vue` が載せる。Vue で書くなら `ui/<Name>.vue` を `ui.board: vueBoard(() => import(...))` で包む（`defineVueBoard` がホストの appContext の下に render するので、ホストの i18n・Vuetify・`useGameHost()` がそのまま使える）。Three.js / Babylon.js / Unity(WebGL) などは `defineGameBoard({ mount })` で直接書いてよい。Vue の盤面では（props / emit は `GameBoardProps` / `GameBoardEmits`、「自分は誰か・何ができるか」は `useGameSession(props, emit, Ruleset)` の `isPlayer / isMyTurn / legalActions / can / send`、駒を選んで動かす系は `useSelectAndMove`。すべて `@engine/sdk/ui`）。ルール判定を UI に書かない。`Secret<T>` は `revealed(x)`、Three.js は `@engine/sdk/ui/three/BaseThreeUI` を継承。画面のテストは jsdom が要るので `*.vitest.ts`（フロントの vitest が `extensions/**/*.vitest.ts` を拾う。`*.test.ts` にすると bun:test が拾って落ちる）。
   - 効果音は `ui/sound/<type>.ts` に `defineSoundProfile({ se, bgm?, onAction?, onStateChange?, bgmFor? })`。開始 / 手番 / 勝敗の共通音は書かなくても鳴る。音源は拡張機能の `ui/assets/sounds/` に置き、リポジトリに含める（ogg か mp3。同じ名前なら ogg を使う。ライセンスを確かめ、出典を同じディレクトリの README に書く。今の音源は Kenney の CC0 素材）。
   - 文言は `locales/ja.json` / `locales/en.json`（`{ "<type>": { name, description, rules, tabs?, ... } }`）。ホストが `games.<type>` の下に取り込むので、画面からは `t("games.<type>.xxx")` で読む。
4. ヘルプ（任意）: 章の本文を Markdown で書き、必要なら `help.ts`（図解・チュートリアル・ヒント）・`glossary`・`roomRules`・ルールセットの `explainInvalidAction` と `rejections` を足す（[extensions/README.md](./extensions/README.md) の「ヘルプの書き方」。`help.test.ts` が検査する）。
5. `index.ts` で `defineGameExtension({ type, version: "1.0.0", name, ruleset, minPlayers, maxPlayers, description, emoji, createOptions?, tensorAdapter?, ui: { category, board: vueBoard(() => import(...)), sound?, messages: { ja, en }, icon?, background?, prepareCreateOptions? } })` を作り、ゲームの配列を default export する（`index.ts` は `@engine/sdk/ui` ではなく `@engine/sdk/ui/GameUI` から import する。バックエンドが Vue を読まないように）。`type` は小文字スネークケース（例 `reversi_3d`）。`ui.icon` / `ui.background`（`GameImage`: URL か `() => import("./icon.png")`）はメニューのアイコン・カードの背景で、無ければ `emoji` を出す。
6. インストール: `packages/extension-host/installed.ts` に import を足し、ルート `package.json` の devDependencies と `packages/extension-host/package.json` の dependencies に `"@engine/ext-<name>": "workspace:*"` を足して `bun install`。
7. AI 学習対象にするなら `ai/<Name>TensorAdapter.ts`（+ `.test.ts` で合法手との 1 対 1 対応を確認）を `tensorAdapter` に付け、`apps/ml/uge_rl/games.py` に `GameSpec`。学習したモデルは `uge_rl.serve` でそのまま対局相手になる。

### proto を変更する

`packages/shared/network/game.proto` を編集 → `task proto`（TS 型、生成物は `network/generated/` にコミット）→ `bun x prettier --write "packages/shared/network/generated/**/*.ts"`（生成物はコミット時に prettier 済みの状態にする）→ `pip install grpcio-tools && python apps/ml/scripts/gen_proto.py`（Python スタブ、`apps/ml/proto/` にコミット）。

## 5. 規約と CI

- **コミット前フック**: `simple-git-hooks` + `lint-staged` が `prettier --write` と `eslint --fix` を staged ファイルに実行する。
- **CI（`.github/workflows/pr-check.yml`）**: PR で次のジョブを走らせる。`test-and-lint` は `bun install --frozen-lockfile --ignore-scripts` → `prettier --check .` → `bun run lint` → `bun run type-check` → `bun run test`（bun:test） → `bun run test:frontend`（vitest）。`ml-test` は Python 3.12 + CPU 版 torch で `apps/ml` の `pytest tests`。`electron-e2e` は Electron のパッケージ版をビルドし、xvfb の下で起動してスモークテスト（`apps/frontend/e2e/electronSmoke.ts`: 画面の表示・管理画面からの拡張機能のインストール・対局）を行う。`bun install` を prettier より先に走らせるのは、**package.json で固定した prettier（3.8.x）を使うため**。順序を変えると最新 prettier のルール差で既存ファイルが落ちる。
- **パッケージの公開（`.github/workflows/publish-packages.yml`）**: タグ `sdk-v<version>` / `builder-v<version>` の push で SDK / ビルダーを GitHub Packages に公開する（そのパッケージのテスト → ビルド → タグと版の一致・同じ版が未公開かの確認 → `npm publish`。認証は `GITHUB_TOKEN`）。手動実行（dry-run 可）もでき、`packages/sdk` / `packages/extension-builder` を変える PR では両方の dry-run が走る。版は `package.json` の `version` と `SDK_VERSION` / `BUILDER_VERSION` と CHANGELOG を一緒に上げる。公開の後に `examples.yml` がサンプルを新しい版で確かめる。
- コミットメッセージは `feat:` / `fix:` / `refactor:` / `ci:` + 日本語の要約（既存ログに倣う）。マージは squash。
- コードコメントは日本語、識別子は英語。
- **Lint は error 0 が必須**（CI の `bun run lint` で落ちる）。`@typescript-eslint/no-explicit-any` は error なので `any` は書かない。
  - 型が本当に不明な値は `unknown` にして、使う場所で絞り込む（`err instanceof Error`, `typeof`, `instanceof THREE.Mesh` など）。
  - ゲームごとの型を消す境界（`GameRegistry.register`, `createSession`, `aiTensorRegistry`）では `BaseGameState` / `BaseGameAction` を使い、どうしても互換が取れない箇所だけ `as unknown as X` と理由コメントを書く。
  - 組み込みアクションは `engine.dispatch({ type: "JOIN", playerId })` とそのまま書く（`dispatch` は `TAction | BuiltinAction` を受け付ける）。マスク済み状態を読むテストは `Masked<TState>`、`prngSecret` は `InternalGameState` にキャストする。
  - Vue コンポーネントでサーバーから届く `Secret<T>` は展開済みなので、`(x as any).value` ではなく `revealed(x)`（`@engine/sdk/ui`）で読む。
  - テストのモック（Socket.IO の `Server` など）は `as unknown as Server` のように実際の型へキャストする。
  - 無効化（`eslint-disable`）で回避しない。
- **TypeScript の厳しさはルートの `tsconfig.base.json` で一元管理**し、全パッケージの tsconfig はそれを `extends` して lib / types / include だけを上書きする（frontend は `@vue/tsconfig` と base の多段 extends で、後者が優先）。有効: `strict`, `verbatimModuleSyntax`（型は `import type`）, `erasableSyntaxOnly`（`constructor(private x)` のようなパラメータプロパティ禁止）, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`。無効: `noUncheckedIndexedAccess`（有効化すると repo 全体で 800 件超のエラーが出るため別 PR 扱い）, `noUnusedLocals/Parameters`（eslint に任せる）。フラグを足すときは base に足し、`bun run type-check` が通ることを確認する。
- **import は相対パスでなくワークスペースごとのエイリアスを使う**（同一パッケージ内でも）。`@/*` → `apps/frontend/src/*`、`@engine/backend/*` → `apps/backend/*`、`@engine/sdk(/*)` → `packages/sdk/*`、`@engine/extension-host(/*)` → `packages/extension-host/*`、`@engine/ext-<name>/*` → `extensions/<name>/*`（拡張機能は tsconfig の paths を置かず node_modules の symlink で解決する）、`@engine/shared/*` → `packages/shared/*`。例外は frontend の `src` 外（`network/`, `electron/`）との行き来と `packages/shared/network/generated/`（`task proto` の生成物）だけ相対パス。
  - 型検査はルート `tsconfig.json` の paths（apps と packages を 1 プログラムで検査するので接頭辞は被らせない）。各パッケージの tsconfig にも同じ paths をエディタ用に置いてある。
  - **実行時の解決は tsconfig の paths ではない**。`@engine/*` はルート `package.json` の devDependencies（`workspace:*`）が張る `node_modules/@engine/*` の symlink、`@/` は `apps/frontend/vite.config.ts` / `vitest.config.ts` の `resolve.alias`。Bun 1.3 は `baseUrl` 無しの paths を **cwd 基準**で解決してしまい、TS 7 は `baseUrl` をエラーにするので、Bun 向けに paths を足しても効かない。新しいワークスペースを作ったら `@engine/<name>` と命名し、ルート `package.json` の devDependencies に `workspace:*` で追加する。

## 6. 既知の落とし穴

- **Windows + git autocrlf**: 作業コピーは CRLF になるため、ローカルの `prettier --check .` が `README.md` / `Taskfile.yml` 等で警告を出すことがある。`--end-of-line auto` を付けると実態が分かる。CI（Linux）では発生しない。
- **`node_modules` の symlink 破損**: リポジトリのフォルダ名を変えると bun の store 内の絶対パス symlink が切れ、`ENOENT reading node_modules/.bun/...` になる。`bun install` は「no changes」と言って直さない。復旧は `rm -rf node_modules apps/*/node_modules packages/*/node_modules && bun install --frozen-lockfile --ignore-scripts && bun x simple-git-hooks`。（`--force` は Windows で simple-git-hooks の postinstall が落ちる）
- **`bun test` で gRPC の `expect(...).rejects.toMatchObject(...)`** は `ServiceError` に含まれる `Metadata` のせいでハングする。try/catch で `err.code` を取り出して比較する（`grpc-rl.test.ts` の `grpcErrorCode` を参照）。
- **`apps/ml/.venv` は eslint/prettier の対象外**にしてある（torch が `.mjs` を同梱するため）。新しい仮想環境を別名で作るなら `eslint.config.mjs` の `ignores` に追加する。
- テストがプロセスを掴んで終わらない場合は `timeout <sec> bun test ...` で保護する（gRPC サーバーやタイマーを起動するテストは `afterAll` で `forceShutdown()` すること）。
- backend のテストで Socket.IO をモックするときは `in(room).fetchSockets()` / `local.in(room).fetchSockets()` / `to(room).emit()` を用意する（`sockets.adapter.rooms` は使われない）。
- `bun test` は全ファイルを 1 プロセスで走らせるので、インメモリリポジトリの中身（セッション・クリーンアップ予約）はファイルをまたいで残る。`beforeEach` で消すこと。
- **フロントのテストは vitest**（`apps/frontend/vitest.config.ts`、`src/**/*.test.ts`）。ルートの `bun run test` は `bun test packages apps/backend extensions` とパスで絞っているので frontend のテストは走らない（拡張機能の画面のテストは `*.vitest.ts` にして bun:test から外し、vitest が拾う）（素の `bun test` を打つと拾ってしまい、jsdom 前提のテストが落ちる）。新しいワークスペースに bun:test を追加したらルート `package.json` の `test` スクリプトにパスを足す。
- Bash ツールで `cd` を含む複合コマンドを実行するとカレントディレクトリがサブパッケージに移ったままになることがある。パスは絶対指定にするか、コマンド先頭でリポジトリルートへ `cd` する。

## 7. 参照

- [README.md](./README.md) — 全体像、アーキテクチャ図、対応ゲーム一覧
- [packages/sdk/README.md](./packages/sdk/README.md) / [extensions/README.md](./extensions/README.md) / [packages/shared/README.md](./packages/shared/README.md) / [packages/shared/ai/README.md](./packages/shared/ai/README.md)
- [apps/backend/README.md](./apps/backend/README.md) / [apps/frontend/README.md](./apps/frontend/README.md) / [apps/ml/README.md](./apps/ml/README.md)
