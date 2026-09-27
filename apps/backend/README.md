# 🚀 Universal Game Engine - Backend

Bun を活用した、低レイテンシ・高並列なゲームサーバーです。Socket.io と **gRPC** のデュアルプロトコルをサポートしています。

## 🏗️ ディレクトリ構造

- `/routes`: HTTP API エンドポイント（認証、マッチメイキングなど）。
- `/rating`: ゲーム毎のレーティング計算と永続化（Strategy パターンによる Elo 等の実装、Anonymous 除外判定）。
- `/bots`: 登録済みボット（所有者・公開範囲・ボットトークン・オンライン状態・切断時の猶予つき離席）。`service.ts` / `presence.ts` / `HybridBotRepository`（Mongo + Redis）/ `InMemoryBotRepository`。
- `/auth`: アカウント（ID / パスワード）とアクセストークン。`service.ts`（登録・ログイン）、`token.ts`（JWT）、`middleware.ts`（Express の `requireAuth`）、`MongoUserRepository` / `InMemoryUserRepository`。
- `/socket`: Socket.io による双方向リアルタイム通信（`index.ts`: ハンドラ、`roomManager.ts`: 在室管理と空室クリーンアップ）。
- **`grpc-server.ts`**: gRPC (Protocol Buffers) による高精度・低オーバーヘッド通信の実装。
- `/store`: セッション管理（`sessionStore.ts`）。真実の状態はリポジトリにあり、メモリはインスタンスごとのキャッシュ。
- `/infra`: データベース統合（`HybridGameRepository`: Redis + MongoDB / `InMemoryDummyRepository`: RL 用）。
- `/ai`: Web Worker で AI の思考を実行する `WorkerAIPlayer`。
- `/network`: gRPC ストリームの管理（`StreamManager`）、Socket.IO インスタンスとクラスタイベント（`io.ts`）。
- `server.ts`: サーバーエントリーポイント。

## 🛠️ 開発ガイド

### 依存関係のインストール

```bash
bun install
```

### 開発サーバーの起動

```bash
bun dev          # HTTP (:3000) + Socket.io + gRPC (:50051) を同時に起動（bun --watch server.ts）
```

強化学習用に Redis / MongoDB なしで起動する場合はリポジトリルートで `task rl`（`RL_MODE=true`）を使います。

### Lint / Format / Test

リポジトリルートで実行します。

```bash
bun run lint            # eslint
bun x prettier --check .
bun test                # bun:test（ルートからは `bun run test`）
```

## 🔐 認証（アカウント登録 / ログイン）

昔ながらの ID / パスワード認証。ユーザーは MongoDB の `game_platform.users` に保存され（`RL_MODE` / テストではインメモリ）、パスワードは Bun 組み込みの `Bun.password`（argon2id）でハッシュ化する。

| エンドポイント                               | 内容                                                                                                                       |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register { username, password }` | アカウントを作り、そのままログイン状態の `{ token, userId }` を返す（201）。ユーザー名の重複は 409 `USERNAME_TAKEN`        |
| `POST /auth/login { username, password }`    | `{ token, userId }`（200）。ユーザー名の大文字小文字は問わない。失敗はユーザーの有無にかかわらず 401 `INVALID_CREDENTIALS` |
| `GET /auth/me`（Bearer）                     | `{ userId, createdAt }`。アカウントが消えていれば 401 `ACCOUNT_NOT_FOUND`                                                  |

- **エラーは `{ error, code }`**。`code`（`USERNAME_INVALID` / `USERNAME_RESERVED` / `USERNAME_TAKEN` / `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG` / `INVALID_CREDENTIALS` / `RATE_LIMITED`）はフロントの i18n（`auth.errors.<code>`）に対応する。
- **ユーザー名 = プレイヤー ID**。JWT の `userId` はユーザー名で、対局の席（`state.players`）・チャットの送信者・`/rooms/my` の判定にそのまま使われる。ユーザー名は英数字とアンダースコア 3〜20 文字、大文字小文字を無視して一意（`usernameLower` の unique index）、変更不可。`spectator` / `anonymous` / `bot_*` はサーバー内部の ID と衝突するので登録できない（`auth/password.ts`）。パスワードは 8〜128 文字。
- **トークンの検証は `auth/token.ts` の `verifyUserToken` に集約**。HTTP は `auth/middleware.ts` の `requireAuth`（`res.locals.userId` → `authedUserId(res)`）、Socket.io は接続時の `handshake.auth.token`、gRPC は `authorization: Bearer <token>` メタデータで同じ関数を通す。**gRPC はトークンなしを `RL_MODE=true` のときだけ `anonymous` として通す**（学習ループ・ローカルのボット配信用）。それ以外では `CreateGame` / `DispatchAction` / `SendChat` / `StreamEvents` / `WaitForTurn` / `SubmitTurn` のすべてが `UNAUTHENTICATED` になる（RL 専用 RPC は従来どおり `PERMISSION_DENIED`）。有効期限は `JWT_EXPIRES_IN`（既定 24h）。トークンはステートレスで、失効させるにはアカウントを消すか `JWT_SECRET` を変える。
- **レート制限**: `/auth/login` と `/auth/register` は接続元 IP ごとに `AUTH_RATE_LIMIT`（既定 10 回/分、インスタンスローカル）。超えると 429 `RATE_LIMITED`。ロードバランサの後ろでは `TRUST_PROXY` を設定しないと接続元 IP が全員同じになる。
- **OAuth を足すとき**: ユーザーには `identities: [{ provider, subject }]` があり、リポジトリに `findByIdentity` / `linkIdentity` がある。プロバイダの検証後に `findByIdentity` → なければ `createUser({ passwordHash: null, identities })`（ユーザー名はそのとき決めさせる）→ `issueSession(user)` で同じトークンを返す関数を `auth/service.ts` に足し、`AuthProvider` に provider 名を追加する。パスワードを持たないユーザーは `/auth/login` では弾かれる。

## 🤖 登録済みボット（`bots/`）

外部プロセスのボットを「ユーザーが所有する登録済みエンティティ」として扱う仕組み。従来の **gRPC External 席**（`playersConfig` の `"grpc_bot"`。認証済みなら誰でも `WaitForTurn` / `SubmitTurn` で操作できる）はそのまま残し、登録済みボットは別枠。

| エンドポイント（要ログイン）                  | 内容                                                                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /bots { name, gameTypes, visibility? }` | 登録 → 201 `{ bot, token }`。**ボットトークン（`ugeb_...`）はこのとき 1 回だけ返す**（サーバーには SHA-256 だけ残る）。既定は `private` |
| `GET /bots?gameType=`                         | 部屋作成時に選べるボット = 公開ボット + 自分のボット。`online` / `mine` 付き                                                            |
| `GET /bots/mine`                              | 自分のボット                                                                                                                            |
| `PATCH /bots/:id`                             | `name` / `gameTypes` / `visibility` の更新（所有者のみ）                                                                                |
| `POST /bots/:id/token`                        | トークン再発行（古いものは即無効。所有者のみ）                                                                                          |
| `DELETE /bots/:id`                            | 削除（所有者のみ）                                                                                                                      |

- **gameTypes はテンソルアダプタのあるゲームだけ**（othello / shogi / chess / go 系）。gRPC ボットは観測テンソル / 行動 ID で指すので、アダプタのないゲームには手番が届かない。
- **ボットトークンは gRPC のボット用 RPC 専用**（`ServeBot` / `WaitForTurn` / `SubmitTurn`）。`CreateGame` 等のユーザー用 RPC に使うと `PERMISSION_DENIED`。`authenticate` は `ugeb_` で始まるトークンをボットとして引き、それ以外を JWT として検証する（`Principal { userId, botId? }`）。
- **`ServeBot`（サーバーストリーム）**: ボットトークンで開くと、そのボットが着席している**全部屋**の手番が `BotTurn { game_id, game_type, player_id, state_tensor, legal_action_ids, state_json }` で届く（部屋一覧のポーリング不要）。接続時点で既に手番の部屋があれば改めて送る。指すのは従来どおり `SubmitTurn`。
- **オンライン状態**: `ServeBot` が生きている間、ストリームを持つインスタンスが Redis の `bot:online:{botId}`（TTL `BOT_PRESENCE_TTL_MS`、既定 30 秒）を `BOT_PRESENCE_REFRESH_MS` ごとに延長する（`bots/presence.ts`）。インスタンスごと落ちても TTL で消える。gRPC サーバーの keepalive（30 秒）で黙って消えたクライアントも `cancelled` になる。
- **切断時は猶予つきで離席**: ストリームが閉じると印を消し、`bot:forfeit` ZSET に `BOT_OFFLINE_GRACE_MS`（既定 60 秒）後の離席を予約する。各インスタンスの `startBotForfeitSweeper` が期限の来た予約を回収し、まだオフラインならそのボットが着席している全部屋で組み込み `LEAVE`（対局中なら敗北、開始前なら席を空ける）。猶予内に再接続すれば予約は取り消される。**人間の Socket 切断は `LEAVE` しない**（再接続できる）ので、ボットだけがこの扱い。
- **部屋作成での指定**: `playersConfig` に `"bot:<uuid>"` を入れる（`gameOptions.ts` の `registeredBotIdOf`）。`socket/index.ts` は着席前に `resolveBotForSeat` で存在・公開範囲（`private` は所有者のみ）・対応ゲーム・オンラインを確かめ、だめなら `error-message`（`BOT_NOT_FOUND` / `BOT_PRIVATE` / `BOT_UNSUPPORTED_GAME` / `BOT_OFFLINE`）を返して部屋を作らない。着席した席は `BotSpec { aiType: "grpc_bot", name: ボット名, botId }`。
- **オーナー確認**: `BotSpec.botId` のある席は、そのボットのトークンでしか `WaitForTurn` / `SubmitTurn` できない（所有者本人の JWT でも不可）。`botId` のない gRPC External 席は認証済みなら誰でも。
- 同時に受ける対局数の上限は設けない（ボットはステートレスに現在の局面から手を選ぶだけ）。1 ユーザーの登録数は `BOTS_PER_USER_LIMIT`（既定 20）。

## 🧩 ビルド済みの拡張機能（`extensions/`）

`EXTENSIONS_DIR`（既定はリポジトリ直下の `installed-extensions/`、Docker では `/app/installed-extensions` にボリュームをマウント）の直下に
`bun run ext:build` の出力ディレクトリを置くと、起動時に読み込んでゲームとして登録する（`installedBundles.ts` の `loadInstalledBundles`。
サーバー本体と AI ワーカーがそれぞれ呼ぶ）。読み込むのは Node 向けのビルド（`server/index.js`）。壊れたバンドル・SDK の合わないバンドル・
登録済みの `type` と重なるバンドルはログを出して飛ばす。

- `GET /extensions`: 読み込めたバンドルの `{ baseUrl, manifest }[]`（認証なし）
- `GET /extensions/files/<dir>/...`: バンドルのファイル（ディレクトリ一覧・ドットファイルは返さない）

置いたコードはサーバーでそのまま実行されるので、`EXTENSIONS_DIR` は管理者だけが書き込めるようにする。反映には再起動が要る（実行時のインストール API は今後）。

## 🔌 リアルタイム通信 (WebSockets)

ゲームの更新は `UniversalEngine` を通じて処理され、`/socket` 配下のハンドラーによって全プレイヤーにブロードキャストされます。
Socket.io の接続には `auth.token` にログインで得た JWT が必要です。

## 🧩 ステートレス構成（複数インスタンス）

バックエンドは何台並べても同じ対局を扱えるように作られている（`RL_MODE` / テスト以外では常にこのモード）。

- **真実はストア**: 対局の状態は `SessionRecord { type, state, bots }` として Redis（`game:session:{gameId}`、終局時は MongoDB にも）に保存される。メモリ上の `sessions` Map はキャッシュで、`ensureSession()` がなければストアから復元する（AI ボットも `bots` から再生成）。
- **着手はロックの中で**: `SocketGameServer.dispatchAction()` が `withSessionLock`（Redis `SET NX PX`）→ ストアより古ければ再読込 → `dispatch` → 配信 → 保存 を行う。Socket.io / HTTP / gRPC / AI のすべての着手がここを通るので、別インスタンスの更新を上書きしない。エンジンを直接進める処理（JOIN / START / LEAVE）は `withSession()` の中で行い `commit()` する。
- **途中参加の禁止と離脱の敗北扱い**: 対局中の空席への組み込み `JOIN` はルールセットが JOIN を受け付ける場合だけ通る。離席（`leave-game` / `POST /game/:id/leave`）は組み込み `LEAVE` で、対局中なら離脱した側の敗北（`RESIGN` があればそれ、なければ強制終了）として終局する（席は空けないので第三者が座れない）。
- **チャットの配信は `chat.ts` の `deliverChat` に集約**（Socket.io `send-chat` / gRPC `SendChat` 共通）。`private` はプレイヤーだけが送れ、宛先指定なら送信者と宛先だけ、未指定ならプレイヤー全員（`:players` ルーム / プレイヤーの gRPC ストリーム）に届く。
- **クライアント由来のアクションは適用前に検証する**: `dispatchAction()` は `engine.validateClientAction()`（`packages/shared/utils/validateClientAction.ts`）で、プレーンな JSON オブジェクトであること（`__proto__` / `constructor` / `prototype` キー、関数・Buffer・NaN 等を拒否）、16KB / 深さ 8 の上限、`type` が文字列であることを確認し、`playerId` / `timestamp` を捨てたうえで、ルールセットに `actionSchema`（zod）があればそれで型・必須項目・範囲を検証する。通った値（未知のキーを落としたもの）だけが `engine.dispatch` に渡り履歴に残る。**着席していないユーザー（観戦者）の着手もここで落とす**（`state.players` に席があるゲームのみ。Novel / サンドボックスのように席の概念がないゲームは誰でも操作できる。ルールセットは playerId が着席済みである前提で `state.hands[playerId]` 等を引いてよい）。拒否は理由つきで `console.warn` し、呼び出し側には「不正な手」として `false` を返す。`{ internal: true }`（deadlineSweeper の TIMEOUT）は対象外。
- **クライアント由来のアクションに組み込みアクションは効かない**: `dispatchAction()` は `engine.dispatch(action, { builtin: false })` で呼ぶので、JOIN の着席・START のフォールバック（ルールセットが START を持たないゲームを PLAYING にする）・TIMEOUT はルールセットの `isValidAction` を通らない限り拒否される。着席は `join-game` / gRPC `Reset` が、時間切れは `deadlineSweeper` が（`{ internal: true }` で）サーバー側から行う。
- **部屋作成の `options` は許可リストを通す**: `gameOptions.ts` の `sanitizeCreateOptions(gameType, options)` が、共通キー（`clientSeed` / `playersConfig` / `addAi`）とゲームごとに登録したキーだけを型・範囲を確かめて通す。`serverSeed` などエンジンの予約キーや `playerIds` / `initialScores` は捨てる（作成者が乱数を固定したり席・点数を決めたりできないように）。
- **部屋作成のレート制限・サイズ制限**: `rateLimiter.ts` の `createGameLimiter`（ユーザー ID ごと、既定 20 回/分。インスタンスローカルなインメモリ計数なので厳密ではなく乱造の抑止用）と `isCreateOptionsWithinLimit`（`options` の JSON が既定 16 KiB 以下）を Socket.io `request-create-game` / gRPC `CreateGame` の両方で通す。上限は環境変数 `CREATE_GAME_RATE_LIMIT` / `CREATE_GAME_OPTIONS_MAX_BYTES`。gRPC は RL_MODE のとき（学習ループが環境の数だけ一斉に部屋を作る）レート制限を掛けない。部屋 ID は `crypto.randomUUID()` で発行する。
- **gRPC ボット（`WaitForTurn`）へ流す局面はボット視点でマスク済み**: `botFactory.ts` の `encodeBotTurn` が `state_json` を `engine.getMaskedState(botId)` から作る（他のプレイヤーへの配信と同じ条件。観測テンソル・合法手はマスク前の状態から計算）。呼び出し元がボットのオーナーかの確認は未実装（TODO）。
- **配信される状態にサーバーシードは含まれない**: `engine.getMaskedState()` が `prngSecret` を取り除く。終局後の開示はリプレイ記録の `finalServerSeed` で行う。
- **配信メタのアクションは閲覧者ごとにマスクされる**: `broadcastLocal()` は `engine.getMaskedAction(action, viewerId)` を通してから `state-update` / `state-patch` に同梱する。ルールセットが `maskAction` を持てばそれに従う（本人にはそのまま。`null` なら同梱しない）。
- **HTTP は `/auth/*` と `/extensions`（ビルド済みの拡張機能の一覧・ファイル。秘密ではなく、ログイン前のゲーム一覧にも使う）以外すべて `requireAuth`**（`/rooms`・`/rooms/:gameType`・`/replays/:gameId` を含む）。例外は部屋一覧の 2 つだけで、`requireAuthOrRlAnonymous` により **`RL_MODE=true` のときだけトークンなしを `anonymous` として通す**（gRPC と同じ規則。`serve.py` のポーリングがログインせずに使う）。無効なトークンは RL_MODE でも 401。
- **リプレイは終局まで非公開**: `GET /replays/:gameId`（要ログイン）は記録に `finalServerSeed`（終局時の追記でだけ付く）が無ければ 404 を返す。対局中の記録には初期状態（配札・サーバーシード）と全アクションがそのまま入っているため。
- **配信（write-behind）**: `@socket.io/redis-adapter` により `io.to(room).emit` と `fetchSockets()` はクラスタ全体に効く。状態更新は「自分のソケットへ配信 → 保存（ロック内） → `serverSideEmit("uge:state-changed")`」で、自分のクライアントは保存を待たずに受け取り、他のインスタンスは保存後に通知を受けて自分に接続しているソケット / gRPC ストリームにだけ配り直す。マスク・ハッシュ・差分パッチは配信先ごとではなく targetId（各プレイヤー / SPECTATOR）ごとに 1 回だけ計算する。`dispatchAction` 経由の更新には「その更新を生んだアクション」が同梱される（`state-update` の第 2 引数 `{ action }` / `state-patch` の `action`。`uge:state-changed` にも載せて他インスタンスも同梱できるようにする）。クライアントの効果音・演出用で、部屋の全員に届くのでアクションに秘匿情報を載せないこと。
- **リプレイ記録は追記ログ**: 完全な履歴は MongoDB の `game_replays` にだけある。`REPLAY_FLUSH_SIZE`（既定 100）手たまるごとに `appendGameRecord()` で追記し、追記できた分はエンジン（＝ Redis のセッション記録）から切り詰めるので、1 手あたりの保存サイズは手数に比例しない。終局時に残りを追記してサーバーシードを開示する。追記はドキュメントの `persistedVersion` で重複排除されるので、古いセッション記録から復元したインスタンスが再送しても記録は壊れない。追記に失敗しても対局は止めず、履歴は次の機会まで保持される。
- **空室クリーンアップ**: `setTimeout` ではなく Redis の ZSET（`game:cleanup`）に予約し、各インスタンスが 15 秒ごとに期限の来たものを取り出して掃除する（取り出しは Lua で原子的なので二重に消えない。掃除前にクラスタ全体の在室を再確認）。
- **ルーム一覧**: `/rooms` は Redis の一覧インデックス（`game:sessions`）から返し、在室数はアダプタ越しに数える。
- **終了**: SIGTERM で接続を閉じて終了する。状態はストアにあるので、クライアントは別のインスタンスへ再接続すれば続きから遊べる。

ローカルで試す: `PORT=3001 bun server.ts` と `PORT=3002 bun server.ts` を同じ Redis に向けて起動し、片方で作った部屋にもう片方から参加する。

## ⚡ 高度な機能

### 1. マルチプロトコル通信

WebSocket による柔軟なイベント駆動通信と、gRPC による型安全で高速なアクション処理を選択可能です。

### 2. State Delta (JSON Patch)

ゲーム状態の全更新を送信するのではなく、**fast-json-patch** を用いた差分（Delta）のみを転送することで、モバイル回線等の帯域制限下でもスムーズな同期を実現します。

### 3. 動的隠匿情報マスク (Secret Masking)

`packages/shared` の `Secret<T>` 型と連携し、プレイヤーの権限（観戦者、対戦者）に応じて機密情報を自動的にマスクして配信します。

## 🏆 レーティング（Rating）

対局終局時に勝敗結果（`GameResult`）に応じて、参加した登録ユーザーのレーティング（Elo レーティング）をゲーム種別ごとに自動計算・永続化します。

- **Strategy パターン (`IRatingStrategy`)**:
  - `EloRatingStrategy`（既定: 1v1 Elo および多人数 Pairwise Elo。初期レート 1500、K=32、下限レート 100）。
  - `GlickoRatingStrategy`（Glicko-1: レーティング偏差 RD を考慮した更新。初期 RD 350、下限 RD 30）。
  - `ratingStrategyRegistry` により、ゲーム種別ごとに別の計算アルゴリズム（Elo / Glicko や固定ポイント制など）を差し替え可能。
- **Anonymous / ゲストの除外**:
  - `anonymous` やゲスト、未登録ユーザーはレート変動しません。
  - レート操作防止のため、参加者に Anonymous / 未登録ユーザーが混ざった対局はアンレート対局（全参加者のレート変動なし）となります。
- **終局時の自動処理 & 二重適用防止**:
  - `SocketGameServer.commit()` 内で `state.status === "FINISHED"` を検知し、未処理の場合に 1 度だけ `processSessionRatings` を実行します。
  - `isRatingProcessed` フラグがセッション記録（`SessionRecord`）にも永続化されるため、分散環境や再接続・リプレイ時にも多重適用されません。
  - レート変動結果は `game-rating-updated` イベントとして Socket.IO ルームへ配信されます。
- **HTTP エンドポイント**:
  - `GET /ratings/:gameType/leaderboard?limit=20`: ゲーム毎のレート上位ランキングを取得。
  - `GET /ratings/user/:username`: 指定ユーザーの全ゲームレーティング情報を取得。
  - `GET /auth/me`: ログインユーザーのプロフィール情報に `ratings` を含めて返却。
