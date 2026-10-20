# 🚀 Universal Game Engine - Backend

Bun を活用した、低レイテンシ・高並列なゲームサーバーです。Socket.io と **gRPC** のデュアルプロトコルをサポートしています。

## 🏗️ ディレクトリ構造

- `/routes`: HTTP API エンドポイント（`auth` / `admins` / `audit` / `bots` / `extensions` / `game` / `rooms` / `replays` / `ratings`、LAN 公開時に画面を配る `site`）。
- `/rating`: ゲーム毎のレーティング計算と永続化（Strategy パターンによる Elo 等の実装、Anonymous 除外判定）。
- `/bots`: 登録済みボット（所有者・公開範囲・ボットトークン・オンライン状態・切断時の猶予つき離席・リプレイ解析の評価器）。`service.ts` / `presence.ts` / `evaluation.ts` / `HybridBotRepository`（Mongo + Redis）/ `InMemoryBotRepository`。
- `/auth`: アカウント（ID / パスワード）とアクセストークン。`service.ts`（登録・ログイン）、`token.ts`（JWT）、`middleware.ts`（Express の `requireAuth`）、`admin.ts`（管理者の判定）、`MongoUserRepository` / `InMemoryUserRepository`。
- `/audit`: 監査ログ（`recordAudit`。ファイル / MongoDB / インメモリ）。
- `/observability`: Prometheus のメトリクス・構造化ログ・アクセスログ。
- `/socket`: Socket.io による双方向リアルタイム通信（`index.ts`: ハンドラ、`roomManager.ts`: 在室管理と空室クリーンアップ）。
- **`grpc-server.ts`**: gRPC (Protocol Buffers) による高精度・低オーバーヘッド通信の実装。
- `/store`: セッション管理（`sessionStore.ts`）。真実の状態はリポジトリにあり、メモリはインスタンスごとのキャッシュ。締切の掃除（`deadlineSweeper.ts`）とプライベートの部屋の入室判定（`roomAccess.ts`）。
- `/infra`: データベース統合（`HybridGameRepository`: Redis + MongoDB / `InMemoryDummyRepository`: `IN_MEMORY_STORE`・テスト用）。
- `/ai`: Web Worker で AI の思考を実行する `WorkerAIPlayer`、席の AI を作る `botFactory.ts`。
- `/extensions`: ビルド済みの拡張機能（バンドル）のインストール・ストア・署名・適合性テスト・リポジトリ（下の「ゲームの拡張機能」）。
- `/asyncPlay`: 非同期対局の手番の通知。
- `/help`: 対局画面のヒント（`hints.ts`）。
- `/replays`: リプレイの AI 解析（`analyze.ts`）。
- `/network`: gRPC ストリームの管理（`StreamManager`）、Socket.IO インスタンスとクラスタイベント（`io.ts`）。
- `chat.ts` / `gameOptions.ts` / `rateLimiter.ts` / `config.ts`: チャットの配信、部屋作成の options の検査、レート制限、設定。
- `/scripts`: デスクトップ版のオフラインモードのサイドカーを作る `buildSidecar.ts`。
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

Redis / MongoDB なしで起動する場合はリポジトリルートで `task dev:memory`（`IN_MEMORY_STORE=true`。1 プロセスだけ・データは再起動で消える。認証などは本番と同じ）を使います。
デスクトップ版のオフラインモードは、このサーバーを 1 つの実行ファイルにまとめたもの（`bun scripts/buildSidecar.ts`。画面だけの import は空にする）を `IN_MEMORY_STORE=true HOST=127.0.0.1 PORT=0 GRPC_ENABLED=false EXIT_ON_STDIN_CLOSE=true` で起動する（`PORT=0` は空いているポート。実際のポートは起動の行 `running on port N` に出る）。LAN に公開するときは `HOST=0.0.0.0` と `STATIC_DIR=<フロントの dist>` で画面も配る（`routes/site.ts`。ページの移動だけを画面に回し、`/runtime-config.js` で接続先をこのページのオリジンにする）。ホストのアカウントを管理者にする（`ADMIN_USERS`）ので、拡張機能は管理画面から入れられ、`EXTENSIONS_STORE_DIR` に残る（`extensions/FileExtensionRepository.ts`。1 プロセスだけが使う前提）。拡張機能のサンドボックスが実行時にファイルから読むもの（QuickJS の WASM と `bun build` でまとめるゲスト側のコード）と Worker（AI・適合性テスト）は、`buildSidecar.ts` が実行ファイルに埋め込む（`UGE_SANDBOX_WASM_BASE64` / `UGE_SANDBOX_GUEST_RUNTIME` / `UGE_STANDALONE_BUILD` を define する）。詳しくは [apps/frontend/README.md](../frontend/README.md) の「オフラインモード」。
強化学習の環境 API（`Reset` / `Step` / `Simulate`）はこのサーバーには無く、学習サーバー [apps/rl-server](../rl-server/README.md)（`task rl`）にあります。

### Lint / Format / Test

リポジトリルートで実行します。

```bash
bun run lint            # eslint
bun x prettier --check .
bun test                # bun:test（ルートからは `bun run test`）
```

## 🔐 認証（アカウント登録 / ログイン）

昔ながらの ID / パスワード認証。ユーザーは MongoDB の `game_platform.users` に保存され（`IN_MEMORY_STORE` / テストではインメモリ）、パスワードは Bun 組み込みの `Bun.password`（argon2id）でハッシュ化する。

| エンドポイント                                                   | 内容                                                                                                                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register { username, password }`                     | アカウントを作り、そのままログイン状態の `{ token, userId }` を返す（201）。ユーザー名の重複は 409 `USERNAME_TAKEN`                                                         |
| `POST /auth/login { username, password }`                        | `{ token, userId }`（200）。ユーザー名の大文字小文字は問わない。失敗はユーザーの有無にかかわらず 401 `INVALID_CREDENTIALS`                                                  |
| `GET /auth/me`（Bearer）                                         | `{ userId, createdAt }`。アカウントが消えていれば 401 `ACCOUNT_NOT_FOUND`                                                                                                   |
| `POST /auth/password { currentPassword, newPassword }`（Bearer） | パスワードの変更（204。設定画面）。今のパスワードが違えば 401 `INVALID_CREDENTIALS`、ゲストは 403。レート制限はログインと共通。変更前に発行したトークンは期限まで有効なまま |

- **エラーは `{ error, code }`**。`code`（`USERNAME_INVALID` / `USERNAME_RESERVED` / `USERNAME_TAKEN` / `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG` / `INVALID_CREDENTIALS` / `RATE_LIMITED`）はフロントの i18n（`auth.errors.<code>`）に対応する。
- **ユーザー名 = プレイヤー ID**。JWT の `userId` はユーザー名で、対局の席（`state.players`）・チャットの送信者・`/rooms/my` の判定にそのまま使われる。ユーザー名は英数字とアンダースコア 3〜20 文字、大文字小文字を無視して一意（`usernameLower` の unique index）、変更不可。`spectator` / `anonymous` / `bot_*` はサーバー内部の ID と衝突するので登録できない（`auth/password.ts`）。パスワードは 8〜128 文字。
- **トークンの検証は `auth/token.ts` の `verifyUserToken` に集約**。HTTP は `auth/middleware.ts` の `requireAuth`（`res.locals.userId` → `authedUserId(res)`）、Socket.io は接続時の `handshake.auth.token`、gRPC は `authorization: Bearer <token>` メタデータで同じ関数を通す。**トークンなしで通る経路は無い**: gRPC の `CreateGame` / `DispatchAction` / `SendChat` / `StreamEvents` / `WaitForTurn` / `SubmitTurn` のすべてがトークンなし・無効なトークンで `UNAUTHENTICATED` になる。有効期限は `JWT_EXPIRES_IN`（既定 24h）。gRPC は既定で平文なので、外から繋がせるときは `GRPC_TLS_CERT` / `GRPC_TLS_KEY`（PEM のパス）で TLS にするか、TLS を終端するプロキシの後ろに置く（トークンがメタデータで流れるため。`GRPC_HOST` で待ち受けるアドレスを絞れる）。トークンはステートレスで、失効させるにはアカウントを消すか `JWT_SECRET` を変える。
- **レート制限**: `/auth/login` と `/auth/register` は接続元 IP ごとに `AUTH_RATE_LIMIT`（既定 10 回/分、インスタンスローカル）。超えると 429 `RATE_LIMITED`。ロードバランサの後ろでは `TRUST_PROXY` を設定しないと接続元 IP が全員同じになる。
- **OAuth を足すとき**: ユーザーには `identities: [{ provider, subject }]` があり、リポジトリに `findByIdentity` / `linkIdentity` がある。プロバイダの検証後に `findByIdentity` → なければ `createUser({ passwordHash: null, identities })`（ユーザー名はそのとき決めさせる）→ `issueSession(user)` で同じトークンを返す関数を `auth/service.ts` に足し、`AuthProvider` に provider 名を追加する。パスワードを持たないユーザーは `/auth/login` では弾かれる。

## 🛡️ 管理者（`auth/admin.ts`）

管理者は拡張機能の管理（`/extensions/admin`）と、他のユーザーの管理者への任命・解除ができる。管理者は 2 種類:

- **初期の管理者**: 環境変数 `ADMIN_USERS`（カンマ区切りのユーザー名、大文字小文字を区別しない）。常に管理者で、画面からは外せない（未登録の名前を書いてもよく、その名前で登録すると管理者になる）。
- **任命された管理者**: 管理者が画面（`/admin/users`）から任命した登録済みユーザー。ユーザーのレコードに `admin: { grantedBy, grantedAt }` を記録する。ゲストは任命できない。

| エンドポイント（管理者のみ） | 内容                                                                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admins`                | `{ admins: [{ username, source: "env" \| "granted", grantedBy, grantedAt, registered }] }`                                       |
| `POST /admins { username }`  | 任命する（201。すでに管理者なら記録はそのまま）。未登録は 404 `USER_NOT_FOUND`、ゲストは 400 `GUEST_NOT_ALLOWED`                 |
| `DELETE /admins/:username`   | 解除する（204）。`ADMIN_USERS` の管理者は 409 `ENV_ADMIN`、自分自身は 409 `CANNOT_REVOKE_SELF`、管理者でなければ 404 `NOT_ADMIN` |

- 管理者かどうかは JWT に載せず、`requireAdmin`・`GET /auth/me` の `isAdmin` のたびに `isAdmin(userId)` がストアを引く。解除はトークンの期限を待たずにすぐ効く。

## 📋 監査ログと運用の見える化（`audit/`・`observability/`）

### 監査ログ

認証・管理者・拡張機能・ボットの操作を「誰が・いつ・何を・何に・結果・接続元」で残す（`audit/types.ts` の `AUDIT_ACTIONS`）。記録は `recordAudit(req, { actor, action, outcome, target?, detail? })`（`audit/auditStore.ts`）。保存に失敗しても操作は止めず、同じ内容を `[audit]` のログ行にも出すので、保存先が落ちていてもログ基盤からたどれる。**パスワード・トークン・PIN は `detail` に入れない**（リポジトリの URL は問い合わせ部分を落とす）。

| 操作                                                                                                        | いつ                                                                      |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `auth.register` / `auth.login` / `auth.login_failed`                                                        | 登録・ログイン（失敗は入力された名前と `code`。総当たりを後から見つける） |
| `auth.password_changed` / `auth.password_change_failed`                                                     | パスワードの変更                                                          |
| `admin.grant` / `admin.revoke`                                                                              | 管理者の任命・解除                                                        |
| `extension.install` / `extension.install_failed` / `extension.signature_added`                              | アップロード・ストアからのインストール（`detail.source`・版・署名の鍵）   |
| `extension.enable` / `extension.disable` / `extension.activate` / `extension.revoke` / `extension.unrevoke` | 有効・無効・現行の版の切り替え・版の停止                                  |
| `repository.add` / `repository.remove`                                                                      | ストアのリポジトリ（トークンは付けたかどうかだけ）                        |
| `bot.create` / `bot.update` / `bot.token_rotated` / `bot.delete`                                            | 登録済みボット                                                            |

保存先は `AUDIT_LOG_DIR` があればファイル（`audit-YYYY-MM.jsonl`。デスクトップ版のオフラインモード）、`IN_MEMORY_STORE` / テストならインメモリ（新しい 1 万件）、それ以外は MongoDB の `audit_log`（`at` の TTL インデックス）。保存期間は `AUDIT_RETENTION_DAYS`（既定 365 日）。書き換え・削除の口は無い。

| エンドポイント（管理者のみ）                        | 内容                                                                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /audit?action=&actor=&outcome=&before=&limit=` | 新しい順 `{ events, next, actions }`。続きは `before=<next>`。`limit` は 1〜200（既定 50）。画面は `/admin/audit` |

### メトリクス・ログ

- **メトリクス**: `METRICS_PORT` を設定すると、そのポートの `GET /metrics` で Prometheus の書式を出す（API のポートとは別。k8s は Pod の annotation `prometheus.io/*` で 9464 を集める）。`uge_http_requests_total` / `uge_http_request_duration_seconds`（ルートは `/rooms/:id` のようなパターン）、`uge_socket_connections`、`uge_sessions_cached`、`uge_game_actions_total{game_type,result}`（`applied` か `rejected:<code>`。ゲームが決める理由は `rejected:game` にまとめる）、`uge_games_finished_total`、`uge_rate_limited_total{limiter}`、`uge_errors_total{kind}`（`uncaught_exception` / `unhandled_rejection` / `http_5xx`）、`uge_audit_events_total` と、プロセスの既定のメトリクス（`uge_process_*` / `uge_nodejs_*`）。値はインスタンスごとなので Prometheus 側で `sum` する。
- **ログ**: `LOG_FORMAT=json` で `console.*` を 1 行 1 件の JSON（`time` / `level` / `msg` / `instance` と項目。Error は `err.stack`）にする。項目つきで残すものは `logEvent(level, msg, fields)`（`observability/logger.ts`）。
- **アクセスログ**: すべての HTTP 要求に要求 ID（`X-Request-Id`。来ていれば引き継ぐ）を付け、終わったら `[http]` の行（メソッド・パス・状態・所要時間・ユーザー・接続元）を出す。`/health` と `/metrics` は出さない。`LOG_ACCESS=false` で止める。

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

- **gameTypes はテンソルアダプタのあるゲームだけ**（reversi / shogi / chess / go 系）。gRPC ボットは観測テンソル / 行動 ID で指すので、アダプタのないゲームには手番が届かない。
- **ボットトークンは gRPC のボット用 RPC 専用**（`ServeBot` / `WaitForTurn` / `SubmitTurn` / `SubmitEvaluation`）。`CreateGame` 等のユーザー用 RPC に使うと `PERMISSION_DENIED`。`authenticate` は `ugeb_` で始まるトークンをボットとして引き、それ以外を JWT として検証する（`Principal { userId, botId? }`）。
- **`ServeBot`（サーバーストリーム）**: ボットトークンで開くと、そのボットが着席している**全部屋**の手番が `BotTurn { game_id, game_type, player_id, state_tensor, legal_action_ids, state_json }` で届く（部屋一覧のポーリング不要）。接続時点で既に手番の部屋があれば改めて送る。指すのは従来どおり `SubmitTurn`。
- **オンライン状態**: `ServeBot` が生きている間、ストリームを持つインスタンスが Redis の `bot:online:{botId}`（TTL `BOT_PRESENCE_TTL_MS`、既定 30 秒）を `BOT_PRESENCE_REFRESH_MS` ごとに延長する（`bots/presence.ts`）。インスタンスごと落ちても TTL で消える。gRPC サーバーの keepalive（30 秒）で黙って消えたクライアントも `cancelled` になる。
- **切断時は猶予つきで離席**: ストリームが閉じると印を消し、`bot:forfeit` ZSET に `BOT_OFFLINE_GRACE_MS`（既定 60 秒）後の離席を予約する。各インスタンスの `startBotForfeitSweeper` が期限の来た予約を回収し、まだオフラインならそのボットが着席している全部屋で組み込み `LEAVE`（対局中なら敗北、開始前なら席を空ける）。猶予内に再接続すれば予約は取り消される。**人間の Socket 切断は `LEAVE` しない**（再接続できる）ので、ボットだけがこの扱い。
- **部屋作成での指定**: `playersConfig` に `"bot:<uuid>"` を入れる（`gameOptions.ts` の `registeredBotIdOf`）。`socket/index.ts` は着席前に `resolveBotForSeat` で存在・公開範囲（`private` は所有者のみ）・対応ゲーム・オンラインを確かめ、だめなら `error-message`（`BOT_NOT_FOUND` / `BOT_PRIVATE` / `BOT_UNSUPPORTED_GAME` / `BOT_OFFLINE`）を返して部屋を作らない。着席した席は `BotSpec { aiType: "grpc_bot", name: ボット名, botId }`。
- **オーナー確認**: `BotSpec.botId` のある席は、そのボットのトークンでしか `WaitForTurn` / `SubmitTurn` できない（所有者本人の JWT でも不可）。`botId` のない gRPC External 席は認証済みなら誰でも。
- 同時に受ける対局数の上限は設けない（ボットはステートレスに現在の局面から手を選ぶだけ）。1 ユーザーの登録数は `BOTS_PER_USER_LIMIT`（既定 20）。
- **リプレイの解析の評価器**（`bots/evaluation.ts`）: `ServeBotRequest.accept_evaluations` で開いたストリームは評価の依頼も受け取る。そのボットは評価器としてもオンライン（`bot:online:evaluator:{botId}`、`startEvaluatorPresence`。切れても離席の予約はしない）になり、`/bots` の `evaluator: true`。`POST /replays/:id/analyze` の `evaluator: "bot:<uuid>"` は `resolveBotEvaluator`（存在・公開範囲・対応ゲーム・評価器としてオンライン。だめなら 409 と `code`）を通してから、局面ごとに `requestBotEvaluation` で `BotTurn { evaluation_id, game_type, player_id, 観測, 合法手, player_id 視点でマスクした局面 }` を送る。ストリームがこのインスタンスに無ければ `uge:bot-evaluate` でクラスタへ流し、ボットの `SubmitEvaluation`（そのボットのトークン専用。依頼したボット以外の答えは捨てる）も依頼したインスタンスに無ければ `uge:bot-evaluation-result` で流す。答えは `BOT_EVALUATION_TIMEOUT_MS`（既定 30 秒）待ち、時間切れ・`error` ならその局面を `EVALUATOR_FAILED` にして残りの局面は試さない。値は手番のプレイヤーから見た 0〜1 で、合法手でない行動 ID は捨て、答えの無い手は `visits: 0`。レート制限（`rateLimiter.ts` の `analyzeLimiters`）は依頼の回数ではなく**局面の数**で、評価器の種類ごとに別の枠（内蔵 AI は `ANALYZE_BUILTIN_POSITIONS_PER_MIN` 既定 600、ボットは中継だけなので `ANALYZE_BOT_POSITIONS_PER_MIN` 既定 3000。1 ユーザー / 分）。画面は評価器を最大 4 つまで選び、評価器ごとに並列で依頼して並べて比べる（`components/replay/AnalysisPanel.vue` / `useReplayAnalysis.ts`）。

## 🧩 ゲームの拡張機能（`extensions/`）

ビルド済みの拡張機能（`bun run ext:build` の出力。形式は `@engine/sdk/extension/bundle`）を 2 通りで受け付ける。どちらも読み込むのはサーバー向けのビルド（`server/index.js`）。

**バンドルのコードはサンドボックスで動かす**（[packages/extension-sandbox/README.md](../../packages/extension-sandbox/README.md)）。ゲームサーバー・AI ワーカー・学習サーバー・適合性テストは
バンドルを `import` せず、`readBundleAt`（`@engine/extension-host/bundleDir`）が QuickJS（WASM）の中で読む。中からはファイル・環境変数・ネットワーク・
Node の組み込みに触れず、1 回の呼び出しの時間（`EXTENSION_SANDBOX_CALL_TIMEOUT_MS`、既定 5 秒）・読み込みの時間（`EXTENSION_SANDBOX_LOAD_TIMEOUT_MS`、既定 15 秒）・
メモリ（`EXTENSION_SANDBOX_MEMORY_MB`、既定 256）に上限がある（超えるとその呼び出しが例外になるだけで、サーバーは止まらない）。読む前に、サーバー向けのファイルが
`manifest.files` の SHA-256 と一致することを確かめる（手で置いたものも）。組み込みのゲーム（`installed.ts`）はサンドボックスに入れない。

- **管理画面からインストール（store）**: 管理者（環境変数 `ADMIN_USERS` と、管理画面で任命したユーザー。「管理者」の節）が `.ugex`（`bun run ext:build <dir> --pack --sign-key <秘密鍵>`）をアップロードする。
  1. `archive.ts` が展開して検査する（manifest の形式・ファイルの一覧と SHA-256 の一致・パス・大きさ `EXTENSION_MAX_BYTES`）。
     続いて**署名**を確かめる（下の「署名」。信頼する鍵で署名されていなければ 422 `UNSIGNED` / `UNTRUSTED_KEY` / `INVALID_SIGNATURE`）。
  2. ストアとの重複・登録済みの `type`・SDK の互換を確かめる。
  3. `EXTENSIONS_CACHE_DIR` に展開し、**適合性テスト**（`@engine/shared/conformance`: 例外なく進むか・決定論・`Math.random` を使わない・合法手が `actionSchema` を通る・マスクできる。`reduce` に渡す状態は凍結する）を **Bun の Web Worker で制限時間つき**（`EXTENSION_CONFORMANCE_TIMEOUT_MS`）で、本番と同じくサンドボックスで読んで走らせる（Node の組み込みを import するバンドルはここで `LOAD_FAILED`）。
  4. 通ったものだけをストア（`extensions` コレクション。アーカイブも同じドキュメント。`IN_MEMORY_STORE` / テストはインメモリ）に保存して登録し、`uge:extensions-changed` で他のインスタンスに知らせる。
  - 他のインスタンスはストアから展開して読み込む（`syncStoredBundles`）。通知を取りこぼしても、知らないゲームの部屋の復元（`ensureSession`）・部屋作成で `ensureGameType` が追いつく。
  - **無効化**（`PATCH /extensions/admin`）は一覧から隠して新しい部屋を作らせないだけ（読み込んだコードは取り除けないので、進行中の部屋はそのまま続き、再起動後も読み込む）。
  - **更新**: 同じ `id` の新しい版をアップロードすると、同じ検査・適合性テストを通ったうえで現行になる。古い版は読み込んだままにし、作成済みの部屋・リプレイは作ったときの版のルールで動かす（ゲームのレジストリが版ごとに定義を持つ。`sessionDefinition(session)`）。`PATCH /extensions/admin { id, activeVersion }` で現行を戻せる。同じ版・古い版のアップロードは 409（`ALREADY_INSTALLED` / `VERSION_NOT_NEWER`）。ルールのバージョンを変えない更新（画面だけ）は同じルールの版の定義を置き換える。
  - ストアは版ごとの `extensions`（`_id` = `<id>@<version>`、アーカイブを含む）と拡張機能ごとの `extension_states`（有効・現行の版）。#129 の形式（`_id` = id）のドキュメントも読める。
- **ストアからインストール（store）**: 管理者が管理画面の「ストア」（`/admin/extensions/store`）で、登録したリポジトリの拡張機能を選ぶ（下の「ストア（リポジトリ）」）。取ってきた `.ugex` はアップロードと同じ 1〜4 を通る。
- **手で置く（dir）**: `EXTENSIONS_DIR`（既定はリポジトリ直下の `installed-extensions/`、Docker では `/app/installed-extensions` にボリュームをマウント）の直下に出力ディレクトリを置いて再起動する。API からは変更できない。
- AI ワーカーはストアに触らない。手で置いたものは起動時に読み、管理画面からのものは要求に付いてくる `bundleRoot`（展開先）から読む。

### 署名（信頼する拡張機能だけを動かす）

ホストは**信頼する鍵（`EXTENSION_TRUSTED_KEYS`）で署名されたバンドルだけ**をインストール・読み込みする（`@engine/extension-host/trust`）。
署名が表すのは「その鍵を持つ人（拡張機能のリポジトリの CI など）が確かめた」ことなので、鍵はホストの外に置き、ホストは公開鍵だけを持つ
（サーバーが自動で署名する形にすると、アップロードできる人なら何にでも署名をもらえてしまう）。

- **形式**: `signature.json`（manifest.json の隣。manifest.files には載らない）に、manifest.json のバイト列への Ed25519 の署名。manifest.files に全ファイルの SHA-256 があるので、これでバンドル全体を守る（`@engine/sdk/extension/signature`）。
- **鍵と署名**: `uge-ext keygen` で鍵を作り、`uge-ext build <dir> --pack --sign-key <秘密鍵>`（CI なら `--sign` で環境変数 `UGE_SIGNING_KEY`）、作った .ugex には `uge-ext sign <file.ugex>`。公開鍵を `EXTENSION_TRUSTED_KEYS`（`名前:base64` をカンマ区切り。鍵を入れ替える間は 2 つ並べる）に入れる。
- **確かめる場所**: インストール時に加えて、読み込むたび（ストア・`EXTENSIONS_DIR`・AI ワーカー・学習サーバー。`readBundleAt`）。ストアやディスクを書き換えられても、鍵を外しても、信頼しないバンドルは動かない。
- **読み込まなかったもの**は管理画面（`GET /extensions/admin` の `state: "rejected"`）に理由つきで出す（`UNSIGNED` / `UNTRUSTED_KEY` / `INVALID_SIGNATURE` / `REVOKED` / `LOAD_FAILED`）。配信（`GET /extensions`・ファイル）にも出さない。
- **署名を後から付ける**: ストアにある同じ版（manifest がちょうど同じ）の署名つきの .ugex をアップロードすると、アーカイブを置き換えて読み込む（200 `signatureAdded: true`。署名を求める前に入れた版のため）。中身が違えば 409 `ALREADY_INSTALLED`。
- **版を止める**: `PATCH /extensions/admin { id, version, revoked: true, reason? }` で、その版を読み込まない（読み込み済みなら登録から外し、そのゲームの部屋のキャッシュを捨てる。部屋は動かせる別の版（ルールのメジャーが同じ）があればそれで復元され、無ければ復元しない）。状態は `extension_states` の `revoked`（他のインスタンスも `uge:extensions-changed` で追いつく）。`revoked: false` でやめる（署名を確かめて読み込み直す）。ストアの版だけ（手で置いたものはディレクトリを消す）。
- **開発用**: `EXTENSION_ALLOW_UNSIGNED=true` なら署名の無いバンドルも読む（管理画面に「署名なし」と出る）。署名があって合わない・知らない鍵のものは読まない。本番では設定しない。

| API                               | 認証   | 内容                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /extensions`                 | なし   | 有効なバンドルの `{ baseUrl, manifest }[]`                                                                                                                                                                                                                                                                                                                                                                     |
| `GET /extensions/files/<dir>/...` | なし   | バンドルのファイル（manifest に載っているものだけ。無効なものも配る）                                                                                                                                                                                                                                                                                                                                          |
| `GET /extensions/admin`           | 管理者 | 全バンドル（手で置いたもの・無効なもの・読み込まなかったもの（`state: "rejected"` と `rejection`）を含む。読み込んだものは `signature`）                                                                                                                                                                                                                                                                       |
| `POST /extensions/admin`          | 管理者 | `.ugex`（`application/octet-stream`）をインストール。201 で適合性テストの結果も返す。失敗は `code`（`INVALID_ARCHIVE` / `INTEGRITY` / `ALREADY_INSTALLED` / `TYPE_CONFLICT` / `INCOMPATIBLE_SDK` / `CONFORMANCE_FAILED`（`details` に結果）/ `CONFORMANCE_TIMEOUT` / `LOAD_FAILED` / `TOO_LARGE` / `UNSIGNED` / `UNTRUSTED_KEY` / `INVALID_SIGNATURE`）。同じ版に署名を付けたときは 200 `signatureAdded: true` |
| `PATCH /extensions/admin`         | 管理者 | `{ id, enabled }` で有効・無効、`{ id, activeVersion }` で現行の版、`{ id, version, revoked, reason? }` でその版を止める・やめる                                                                                                                                                                                                                                                                               |

### ストア（リポジトリ。`extensions/repositories.ts`）

**リポジトリ**は、`.ugex` とカタログ（`uge-repository.json`。形式は `@engine/sdk/extension/repository`、`uge-ext repo-index` が作る）を置いた静的なサイト。
管理画面の「ストア」が全リポジトリのカタログをまとめて並べ（検索・分類・「更新あり」の絞り込み）、選んだ版の `.ugex` をサーバーが取ってきてインストールする。

- **リポジトリの登録**: 環境変数 `EXTENSION_REPOSITORIES`（カタログの URL をカンマ区切り。画面から外せない）と、管理画面で足したもの（ストアの `extension_sources`。足すときにカタログが読めることを確かめる）。非公開のリポジトリにはトークンを付けられ（API では返さない）、カタログと**同じオリジンへの通信にだけ** `Authorization: Bearer` で付ける（リダイレクトは自分でたどり、別のオリジンには付けない）。
- **取りに行くもの**: 登録したリポジトリのカタログと、そのカタログが指す `.ugex` だけ（クライアントが送るのはリポジトリの URL・id・版で、任意の URL は読ませない）。http(s) だけ、制限時間 `EXTENSION_REPOSITORY_TIMEOUT_MS`（既定 15 秒）、大きさはカタログ 2 MiB・`.ugex` `EXTENSION_MAX_BYTES`。
- **内側のアドレス（SSRF）**: 管理画面で足したリポジトリは、ループバック・プライベート・リンクローカル（クラウドのメタデータ）などサーバーの内側のアドレスを取りに行かない（`REPOSITORY_INTERNAL_ADDRESS`。`extensions/networkGuard.ts`）。ホスト名は DNS で引いて確かめ、リダイレクト先も 1 回ずつ確かめる（確かめた後の DNS のすり替えまでは止めきれない）。LAN に置いたリポジトリを使うときは `EXTENSION_REPOSITORY_ALLOW_PRIVATE=true`。`EXTENSION_REPOSITORIES` のリポジトリは運用者が決めたものなので制限しない。
- **信頼**: カタログは置き場所を教えるだけ。取ってきた `.ugex` はカタログの SHA-256（`CHECKSUM_MISMATCH`）と id・版（`INDEX_MISMATCH`）を照合し、そのあとはアップロードと同じく署名と適合性テストで決める。
- **カタログの覚え方**: インスタンスごとに `EXTENSION_REPOSITORY_CACHE_MS`（既定 10 分）。読めなかったリポジトリも理由つきで覚え、一覧に出す（他のリポジトリは出す）。`?refresh=1` で読み直す。インストールのときは必ず読み直す。
- **状態**: `available`（入れられる）/ `installed`（入れた版が最新）/ `update`（新しい版がある）/ `incompatible`（このホストの SDK で動かせる版が無い）。入れるのは、版を指定しなければ動かせる版のうち一番新しいもの。

| API                                          | 認証   | 内容                                                                                                                           |
| -------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET /extensions/admin/repositories`         | 管理者 | 登録したリポジトリ（`origin: "env" \| "admin"`・`hasToken`）                                                                   |
| `POST /extensions/admin/repositories`        | 管理者 | `{ url, name?, token? }` で足す。失敗は `INVALID_URL` / `REPOSITORY_EXISTS` / `REPOSITORY_FETCH_FAILED` / `INVALID_REPOSITORY` |
| `DELETE /extensions/admin/repositories?url=` | 管理者 | 管理画面で足したものを外す（入れた拡張機能はそのまま。環境変数のものは 409 `REPOSITORY_FIXED`）                                |
| `GET /extensions/admin/catalog[?refresh=1]`  | 管理者 | `{ repositories, extensions }`。拡張機能ごとに全版・動かせるか・インストール済みの版・状態                                     |
| `POST /extensions/admin/catalog/install`     | 管理者 | `{ repository, id, version? }` でインストール。応答・失敗は `POST /extensions/admin` と同じ（加えて上の照合の失敗）            |

バンドルのサーバー向けのコードはサンドボックスで動き、信頼する鍵で署名されたものだけを読むが、ゲームの中身（ルールの公平さ・画面の表示）までは確かめない。管理者と署名の鍵は信頼できる人だけに渡す。

## 🔌 リアルタイム通信 (WebSockets)

ゲームの更新は `UniversalEngine` を通じて処理され、`/socket` 配下のハンドラーによって全プレイヤーにブロードキャストされます。
Socket.io の接続には `auth.token` にログインで得た JWT が必要です。

- **手の拒否**: `dispatch-action` を拒否すると、送った本人に `action-rejected { gameId, scope, code, params?, message }` を返す（`SocketGameServer.dispatchActionWithReason`）。`scope: "game"` はルールセットの `explainInvalidAction` の理由（画面は `games.<type>.rejections.<code>`）、`"engine"` は共通の理由（`NOT_SEATED` / `MALFORMED` / `NOT_YOUR_TURN` / `NOT_PLAYING` / `INVALID`。画面は `help.rejections.<code>`）。
- **ヒント**: `request-hint { gameId }` → `hint { gameId, version, action }` か `hint-unavailable { gameId, code }`（`help/hints.ts`）。盤面がヒントを描けるゲーム（`ui.help.hints`）で、手番のプレイヤーに人間の相手がいないときだけ。AI には見える情報だけを渡し（`getAiView`）、Worker の MCTS で `HINT_THINK_TIME_MS`（既定 1000ms）考える。回数は `HINT_RATE_LIMIT`（1 ユーザーあたり / 分、既定 10）。`room-info` の `botPlayerIds` で、画面は人間の相手がいるかを判断してボタンを出す。

## 🔒 プライベートの部屋（`store/roomAccess.ts`）

部屋を作るときに `request-create-game` の `private: true`（`options` の外。ルールの設定ではなく入室の設定なので `sanitizeCreateOptions` は通さない）を付けると、サーバーが 6 桁の PIN（`crypto.randomInt`）を作り、作成者にだけ `game-created` の第 2 引数 `{ pin }` で返す。

- **入れる人**: 作成者・着席しているプレイヤー・正しい PIN を出した人（`join-game` の `pin`）。入れなければ `join-denied { gameId, code: "PIN_REQUIRED" | "PIN_INVALID" | "RATE_LIMITED" }` を返し、部屋には入れない（観戦も同じ）。判定はストアの最新の記録で行う。
- **PIN を試す回数**: ユーザーごと・接続元 IP ごとに `ROOM_PIN_RATE_LIMIT` 回 / 分（既定 10。ゲストを作り直しても IP で止まる）。比較は `timingSafeEqual`。
- **PIN の置き場所**: 部屋の記録（`SessionRecord.access`）だけ。配信する状態・一覧（`GET /rooms` は `private: true` だけ）には入らない。部屋に入れた人には `room-info` の `pin` で渡す（招待用）。
- **同じ判定を通す口**: `send-chat`（部屋に入ったソケットだけ）、`GET /game/:id/state`（作成者・プレイヤーだけ。403 `PRIVATE_ROOM`）、gRPC の `StreamEvents` / `SendChat`（PIN の口が無いので作成者・プレイヤーだけ。`PERMISSION_DENIED`）。着手は元から着席しているプレイヤーだけ。
- **リプレイ**: 記録に `private` が付き、`GET /replays/:id`・解析は、その対局に着席したプレイヤー（初期状態の席と `JOIN`）にだけ返す（他の人には 404）。
- **限界**: 簡易の認証で、PIN を知っている人は誰でも入れる。部屋の ID は一覧に出る。

## 🧩 ステートレス構成（複数インスタンス）

バックエンドは何台並べても同じ対局を扱えるように作られている（`IN_MEMORY_STORE` / テスト以外では常にこのモード）。

- **真実はストア**: 対局の状態は `SessionRecord { type, state, bots }` として Redis（`game:session:{gameId}`、終局時は MongoDB にも）に保存される。メモリ上の `sessions` Map はキャッシュで、`ensureSession()` がなければストアから復元する（AI ボットも `bots` から再生成）。
- **着手はロックの中で**: `SocketGameServer.dispatchAction()` が `withSessionLock`（Redis `SET NX PX`）→ ストアより古ければ再読込 → `dispatch` → 配信 → 保存 を行う。Socket.io / HTTP / gRPC / AI のすべての着手がここを通るので、別インスタンスの更新を上書きしない。エンジンを直接進める処理（JOIN / START / LEAVE）は `withSession()` の中で行い `commit()` する。
- **途中参加の禁止と離脱の敗北扱い**: 対局中の空席への組み込み `JOIN` はルールセットが JOIN を受け付ける場合だけ通る。離席（`leave-game` / `POST /game/:id/leave`）は組み込み `LEAVE` で、対局中なら離脱した側の敗北（`RESIGN` があればそれ、なければ強制終了）として終局する（席は空けないので第三者が座れない）。
- **チャットの配信は `chat.ts` の `deliverChat` に集約**（Socket.io `send-chat` / gRPC `SendChat` 共通）。`private` はプレイヤーだけが送れ、宛先指定なら送信者と宛先だけ、未指定ならプレイヤー全員（`:players` ルーム / プレイヤーの gRPC ストリーム）に届く。
- **クライアント由来のアクションは適用前に検証する**: `dispatchAction()` は `engine.validateClientAction()`（`packages/sdk/validateClientAction.ts`）で、プレーンな JSON オブジェクトであること（`__proto__` / `constructor` / `prototype` キー、関数・Buffer・NaN 等を拒否）、16KB / 深さ 8 の上限、`type` が文字列であることを確認し、`playerId` / `timestamp` を捨てたうえで、ルールセットに `actionSchema`（zod）があればそれで型・必須項目・範囲を検証する。通った値（未知のキーを落としたもの）だけが `engine.dispatch` に渡り履歴に残る。**着席していないユーザー（観戦者）の着手もここで落とす**（`state.players` に席があるゲームのみ。Novel / サンドボックスのように席の概念がないゲームは誰でも操作できる。ルールセットは playerId が着席済みである前提で `state.hands[playerId]` 等を引いてよい）。拒否は理由つきで `console.warn` し、呼び出し側には「不正な手」として `false` を返す。`{ internal: true }`（deadlineSweeper の TIMEOUT）は対象外。
- **クライアント由来のアクションに組み込みアクションは効かない**: `dispatchAction()` は `engine.dispatch(action, { builtin: false })` で呼ぶので、JOIN の着席・START のフォールバック（ルールセットが START を持たないゲームを PLAYING にする）・TIMEOUT はルールセットの `isValidAction` を通らない限り拒否される。着席は `join-game` が、時間切れは `deadlineSweeper` が（`{ internal: true }` で）サーバー側から行う。
- **部屋作成の `options` は許可リストを通す**: `gameOptions.ts` の `sanitizeCreateOptions(gameType, options)` が、共通キー（`clientSeed` / `playersConfig` / `addAi` / 非同期対局の `asyncTurnDays`）とゲームごとに登録したキーだけを型・範囲を確かめて通す。`serverSeed` などエンジンの予約キーや `playerIds` / `initialScores` は捨てる（作成者が乱数を固定したり席・点数を決めたりできないように）。
- **部屋作成のレート制限・サイズ制限**: `rateLimiter.ts` の `createGameLimiter`（ユーザー ID ごと、既定 20 回/分。インスタンスローカルなインメモリ計数なので厳密ではなく乱造の抑止用）と `isCreateOptionsWithinLimit`（`options` の JSON が既定 16 KiB 以下）を Socket.io `request-create-game` / gRPC `CreateGame` の両方で通す。上限は環境変数 `CREATE_GAME_RATE_LIMIT` / `CREATE_GAME_OPTIONS_MAX_BYTES`（学習ループが環境を一斉に作るのは学習サーバーの方なので、ここには例外を置かない）。部屋 ID は `crypto.randomUUID()` で発行する。
- **gRPC ボット（`WaitForTurn`）へ流す局面はボット視点でマスク済み**: `botFactory.ts` の `encodeBotTurn` が `state_json` を `engine.getMaskedState(botId)` から作る（他のプレイヤーへの配信と同じ条件。観測テンソル・合法手はマスク前の状態から計算）。登録済みボットの席（`BotSpec.botId` あり）はそのボットのトークンでしか `WaitForTurn` / `SubmitTurn` できない（上の「登録済みボット」）。
- **配信される状態にサーバーシードは含まれない**: `engine.getMaskedState()` が `prngSecret` を取り除く。終局後の開示はリプレイ記録の `finalServerSeed` で行う。
- **配信メタのアクションは閲覧者ごとにマスクされる**: `broadcastLocal()` は `engine.getMaskedAction(action, viewerId)` を通してから `state-update` / `state-patch` に同梱する。ルールセットが `maskAction` を持てばそれに従う（本人にはそのまま。`null` なら同梱しない）。
- **HTTP は `/auth/*` と `/extensions`（ビルド済みの拡張機能の一覧・ファイル。秘密ではなく、ログイン前のゲーム一覧にも使う。`/extensions/admin` は要管理者）以外すべて `requireAuth`**（`/rooms`・`/rooms/:gameType`・`/replays/:gameId` を含む。`serve.py` の部屋一覧のポーリングもボット用アカウントでログインする）。
- **リプレイは終局まで非公開**: `GET /replays/:gameId`（要ログイン）は記録に `finalServerSeed`（終局時の追記でだけ付く）が無ければ 404 を返す。対局中の記録には初期状態（配札・サーバーシード）と全アクションがそのまま入っているため。
- **配信（write-behind）**: `@socket.io/redis-adapter` により `io.to(room).emit` と `fetchSockets()` はクラスタ全体に効く。状態更新は「自分のソケットへ配信 → 保存（ロック内） → `serverSideEmit("uge:state-changed")`」で、自分のクライアントは保存を待たずに受け取り、他のインスタンスは保存後に通知を受けて自分に接続しているソケット / gRPC ストリームにだけ配り直す。マスク・ハッシュ・差分パッチは配信先ごとではなく targetId（各プレイヤー / SPECTATOR）ごとに 1 回だけ計算する。`dispatchAction` 経由の更新には「その更新を生んだアクション」が同梱される（`state-update` の第 2 引数 `{ action }` / `state-patch` の `action`。`uge:state-changed` にも載せて他インスタンスも同梱できるようにする）。クライアントの効果音・演出用で、部屋の全員に届くのでアクションに秘匿情報を載せないこと。
- **リプレイ記録は追記ログ**: 完全な履歴は MongoDB の `game_replays` にだけある。`REPLAY_FLUSH_SIZE`（既定 100）手たまるごとに `appendGameRecord()` で追記し、追記できた分はエンジン（＝ Redis のセッション記録）から切り詰めるので、1 手あたりの保存サイズは手数に比例しない。終局時に残りを追記してサーバーシードを開示する。追記はドキュメントの `persistedVersion` で重複排除されるので、古いセッション記録から復元したインスタンスが再送しても記録は壊れない。追記に失敗しても対局は止めず、履歴は次の機会まで保持される。
- **空室クリーンアップ**: `setTimeout` ではなく Redis の ZSET（`game:cleanup`）に予約し、各インスタンスが 15 秒ごとに期限の来たものを取り出して掃除する（取り出しは Lua で原子的なので二重に消えない。掃除前にクラスタ全体の在室を再確認）。
- **ルーム一覧**: `/rooms` は Redis の一覧インデックス（`game:sessions`）から返し、在室数はアダプタ越しに数える。
- **終了**: SIGTERM で接続を閉じて終了する。状態はストアにあるので、クライアントは別のインスタンスへ再接続すれば続きから遊べる。

ローカルで試す: `PORT=3001 bun server.ts` と `PORT=3002 bun server.ts` を同じ Redis に向けて起動し、片方で作った部屋にもう片方から参加する。

## ⏳ 非同期対局（1 手 N 日。`asyncPlay/`）

BoardGameArena の「ターン制」のように、接続していなくても何日もかけて 1 局を指せる部屋。

- **作り方**: 部屋作成の `options.asyncTurnDays`（`1 / 2 / 3 / 5 / 7 / 14`。`config.ts` の `ASYNC_TURN_DAY_CHOICES`）。どのゲームでも使える共通キーで、`gameOptions.ts` の `engineOptionsFor` がエンジンの持ち時間 `turnClock: { limitMs: 日数 × 24h, async: true }` に置き換える（Socket.io `request-create-game` / gRPC `CreateGame`）。ルールセットには何も書かなくてよい。
- **締切**: エンジンが状態の `turnClock`（`@engine/sdk` の `TurnClock`）に記録し、手番に新しいプレイヤーが加わるたびに引き直す。`commit()` は `effectiveDeadline(state)`（ルールセットの `turnDeadline` と早い方）を `game:deadline` に予約し、`deadlineSweeper` が期限の来たものに `TIMEOUT` を送る（`getTimeoutAction` → `RESIGN` → 強制終了）。同時手番でまだ指していない人が何人もいれば、同じ掃除で続けて時間切れになる。
- **通知**: `commit()` が保存の前に「新しい手番が始まったか」（`turnClock.sequence`）を見て、手番のプレイヤー（ボットを除く）に `kind: "turn"`、終局したら全プレイヤーに `kind: "finished"` を送る（`asyncPlay/turnNotifier.ts`）。送った手番は `SessionRecord.turnNoticeKey` に残すので、別インスタンス・再接続で二度送らない。既定の送り先は Socket.IO のユーザーごとのルーム `user:<userId>`（接続時に入る）の `turn-notification { kind, gameId, gameType, userId, deadline? }` で、フロントは対局画面を開いていなくても画面の上のバーと OS の通知（許可されていれば）で知らせる。**接続していない人への通知（Web Push・メールなど）はまだ無い**。`registerTurnNotifier(notifier)` で送り先を足せる。
- **部屋を消さない**: 誰も居なくなった部屋は通常 5 分で消えるが、対局中の非同期対局は消さない（`socket/roomManager.ts` の `cleanupDelayFor`。掃除の直前にもストアの状態で確かめる）。開始前（相手待ち）と終局後は `ASYNC_ROOM_TIMEOUT_MS`（既定 7 日）残す。Redis のセッションの TTL は 24h ではなく持ち時間 + 7 日（`HybridGameRepository` の `sessionTtlSec`。手を指すたびに延びる）。
- **一覧**: `GET /rooms/my` の各部屋に `status` / `async` / `isMyTurn` / `deadline` が入り、自分の番の部屋・締切の近い部屋から並ぶ。フロントのゲーム一覧の「参加中のゲーム」に出る。
- **切断しても負けにならない**のは通常の部屋と同じ（離席の `LEAVE` を送ったときだけ敗北）。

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
