# 🎨 Universal Game Engine - Frontend

Vue 3 + Vite + TypeScript をベースとした、インタラクティブで高性能なゲームクライアントです。ブラウザおよび **Electron** によるデスクトップアプリとして動作します。

## 🏗️ ディレクトリ構造

- `/src/components`: UI 基盤部品（対局・リプレイの枠、ヘルプ、Provably Fair パネルなど）。各ゲームの盤面コンポーネント・Three.js の UI クラス・効果音・文言は拡張機能（`extensions/<name>/ui`・`locales`）にある。
- `/src/extensionBundles/`: サーバーにインストールされたビルド済みの拡張機能（`GET /extensions`）を起動時（`main.ts`）・ゲーム一覧を開いたとき・知らないゲームの URL を開いたとき（ルーターのガード）に読み込んで登録する。一覧から消えた（無効にされた）ゲームは一覧から隠す。管理者向けの管理画面は `/src/views/AdminExtensionsView.vue`（`/admin/extensions`）。**バンドルのコードはページで動かさない**: ルール・文言・ヘルプ・効果音はサーバー向けのエントリをサンドボックス（QuickJS の WASM。`browserSandbox.ts`）で読み、盤面は `/src/boardFrame/` の iframe に載せる。
- `/src/boardFrame/` と `board-frame.html`: 拡張機能の盤面を載せる iframe（`sandbox="allow-scripts"` なので別オリジン扱い）。ホスト側の `frameBoard.ts` は普通の盤面（`GameBoard`）として振る舞い、`frameMain.ts`（iframe の中）がバンドルのブラウザ向けのエントリを読んで盤面を mount する。やりとりは `protocol.ts`（MessageChannel）。iframe から読むスクリプトは CORS（Origin: null）になるので、静的ファイルに `Access-Control-Allow-Origin: *` を付ける（`public/_headers`（Cloudflare Pages）・`nginx.conf`（Dockerfile）・Electron の `app://`・vite の `server.cors`）。
- `/src/games/registry.ts`: 登録済みの拡張機能（`@engine/extension-host`。組み込み + バンドル）の画面定義から、ゲーム選択画面の一覧・盤面（`ui.board`。`src/components/game/GameBoardHost.vue` が `mount(el, ctx)` で載せる）・部屋作成前のフック（`prepareCreateOptions`）を引く。ゲームの文言は `src/i18n` が拡張機能の `ui.messages` を `games.<type>` の下に取り込む。
- Three.js の盤面は `@engine/sdk/ui/three/BaseThreeUI`（scene / camera / renderer / OrbitControls / リサイズ / 描画ループ / 破棄の共通化）を継承する。
- ゲームの 3D モデル・テクスチャ・音源はホストに置かず、拡張機能に同梱する（`extensions/<name>/ui/assets/`。[extensions/README.md](../../extensions/README.md) の「アセット」）。`/public` にあるのはホスト自身のもの（アイコン・共通の効果音）だけ。
- `/src/sound`: 効果音・BGM（Web Audio）。ゲームごとの定義と音源は拡張機能の `ui/sound/<type>.ts` と `ui/assets/sounds/`、共通音の音源は `/public/sounds/common/`（下記「サウンド」）。
- `/network`（`src` の外）: ネットワーククライアント。画面が使うのは Socket.io（`SocketIoClient.ts`）と REST（`RestClient.ts`）。`GrpcNetworkClient.ts` は Node.js の `@grpc/grpc-js` を使うクライアントで、ブラウザでは使わない（gRPC はボット・外部のクライアント向け）。
- `/src/views`: 画面（ゲーム一覧 `SelectionView`・部屋一覧 `RoomListView`・対局 `GameView`・リプレイ `ReplayView`・ボット `BotsView`・設定 `SettingsView`・管理画面 `AdminExtensionsView` / `AdminExtensionStoreView` / `AdminUsersView` / `AdminAuditView`）。
- `/src/asyncPlay`: 非同期対局の持ち時間の入力と手番の通知（`useTurnNotifications.ts`。画面の上のバーと OS の通知）。
- `/src/replays`: リプレイの取得・ファイルへの保存・読み込み（下記「リプレイ」）。`/src/components/replay/` は分岐リプレイと AI 解析の画面。
- `/src/rooms/roomPins.ts`: プライベートの部屋の PIN を覚えておく。
- `/src/help`: ヘルプの文言の読み出し（`helpMessages.ts`。描画は `/src/components/help/`）。
- `/src/security/csp.ts`: Content Security Policy（下記）。
- `/electron`: Electron メインプロセスおよび プリロードスクリプト。
- `/src/i18n`: 多言語対応（日本語・英語など）。
- `/src/views/SettingsView.vue`（`/settings`。ゲーム一覧のサイドバーの「設定」から）: アカウント（ユーザー名・登録日、ゲストは表示名の変更、登録ユーザーはパスワードの変更 `POST /auth/password`、ログアウト）・テーマ・言語・サウンド（`SoundSettings.vue` をサウンドのメニューと共有）・非同期対局の OS 通知の許可・開発者モード。設定は `store/ui.ts` が localStorage に保存する。開発者モード（`devMode`、既定 off）のときだけ対局画面に生の状態（Debug パネル）を出す。
- `/src/store/bots.ts` + `/src/views/BotsView.vue`（`/bots`）: 登録済みボットの管理（登録・対応ゲーム・公開範囲・トークン再発行・削除。トークンは登録 / 再発行の直後に 1 回だけ表示）。部屋作成の「カスタムマッチ」では `store.fetchAvailable(gameType)` で取った**オンラインの**登録済みボットがスロットの選択肢（値は `bot:<id>`）に並ぶ。サーバーに拒否されたとき（オフラインになった等）は `SocketIoClient.createGame` が `error-message` で reject するのでダイアログに表示する。
- `/src/store/auth.ts`: ログイン / アカウント登録（`POST /auth/login` / `POST /auth/register`）とトークンの保持（`localStorage` の `game_token` / `game_username`）。失敗は `AuthError { code }` で投げ、画面（`components/Login.vue`）が `auth.errors.<code>` で翻訳して表示する。ルーターの `beforeEach` はトークンの有無だけを見る（期限切れはサーバーへの接続時に 401 / `Invalid token` になるので、ログアウトして再ログイン）。

## 🛠️ 開発ガイド

### 依存関係のインストール

```bash
bun install
```

### 開発サーバーの起動

```bash
bun dev          # ブラウザ版の起動
bun run dev:electron # Electron 版の起動
```

### テスト（vitest）

```bash
bun run test          # 一回実行（CI と同じ）
bun run test:watch    # watch モード
```

`src/**/*.test.ts` と `electron/**/*.test.ts`、拡張機能の画面のテスト `extensions/**/*.vitest.ts` が対象（設定は `vitest.config.ts`。jsdom 環境、Vuetify はインライン化済み）。コンポーネントは `@vue/test-utils` の `mount` に Vuetify を plugin として渡す（例: `src/components/__tests__/ThemeSwitcher.test.ts`）。

### ビルドとパッケージング

```bash
bun run build          # ブラウザ版のビルド
bun run build:electron # Electron デスクトップアプリのパッケージング（出力は release/。オフラインモードのサーバーも作って同梱する）
bun run build:sidecar  # オフラインモードのサーバーだけを作る（sidecar/uge-server(.exe)）
```

パッケージ版の画面は `file://` ではなく `app://bundle/` で配る（`electron/appProtocol.ts`。history モードのルーターと `/sounds/...` などのルート絶対パスをそのまま使うため）。接続先のサーバーはビルド時の `VITE_API_BASE_URL` で決まる（オフラインモードを除く）。

### リプレイ（`/replay/:gameType/:recordId?`）

- 終局すると対局画面に「リプレイを見る」「リプレイを保存」が出る（`GenericGameView.vue`）。部屋の一覧でも、終局した部屋には「リプレイを見る」が出る。部屋は誰もいなくなると自動で片付けられ、それまで見られる（サーバーの記録 `GET /replays/:id`）。
- 「リプレイを保存」は記録（GameRecord）をそのまま JSON にして `<ゲーム>-<日時>-<ID>.uge-replay.json` に保存する。リプレイの画面（部屋の一覧のバーの「保存したリプレイを開く」→ `/replay/<ゲーム>`）の「ファイルから読み込む」で開く。別のゲームの記録なら、そのゲームのリプレイの画面に移ってから開く。手元のサーバー（オフライン・LAN）では部屋を片付けると記録も消えるので、残したい対局は保存する。
- 共通の処理は `src/replays/replayFile.ts`（取得・保存・読み込みの検査）。

### オフラインモード（デスクトップ版）

インターネットにつながず、この PC だけで遊ぶモード（AI 対戦・同じ PC での対戦）。メニューの「モード → オフラインモード」で切り替える（アプリを起動し直す。設定は userData の `offline.json`）。起動時の `--offline` / `--online` でも選べる。

- ゲームサーバーは `apps/backend` をそのまま使う。`apps/backend/scripts/buildSidecar.ts` が Bun の standalone executable（1 ファイル）にまとめ、electron-builder が `extraResources` の `sidecar/` に同梱する。main（`electron/offlineServer.ts`）がそれを子プロセスとして起動する（開発中は `bun run apps/backend/server.ts`）。
- サーバーは `IN_MEMORY_STORE`（Redis / MongoDB なし）、`127.0.0.1` の空いているポートだけで待ち受け、gRPC は起動しない。データはアプリを閉じると消える。標準入力が閉じたら終わるので、アプリが落ちてもサーバーは残らない。
- 接続先は preload の `electronAPI.apiBaseUrl` で画面に渡す（`src/config.ts` が `VITE_API_BASE_URL` より優先する）。CSP は Electron のビルドだけ `127.0.0.1` の任意のポートを許す。
- 画面は別のセッション（`persist:offline`）で開くので、ログイン状態（localStorage）はオンラインと混ざらない。
- **ホストはログインしない**: main が起動のたびに手元のサーバーにローカルの管理者アカウント（OS のユーザー名から。使えなければ `host`）を作り、preload の `electronAPI.localSession` で画面に渡す（`src/store/auth.ts` の `adoptLocalSession`）。LAN の参加者のアカウントは保存されないので、ログイン画面はゲストで始める。JWT の鍵は `offline.json` に残すので、起動し直してもゲストのログインは続く。
- **拡張機能**: ホストは管理者なので、管理画面（`/admin/extensions`）から `.ugex` を入れられる（検査・署名・適合性テストはオンラインと同じ）。入れたものは userData の `extension-store/` に残る（`EXTENSIONS_STORE_DIR`、`apps/backend/extensions/FileExtensionRepository.ts`）。信頼する鍵は、アプリに組み込んだもの（ビルド時の `UGE_BUILTIN_TRUSTED_KEYS`）・管理画面の「信頼する鍵」で足したもの（`offline.json` の `trustedKeys`。足すとアプリが起動し直す）・起動時の `UGE_EXTENSION_TRUSTED_KEYS`。拡張機能のサーバー向けのコードはサイドカーの中の QuickJS で動く（WASM とゲスト側のコードはサイドカーを作るときに埋め込む）。
- データの置き場所（userData）は `UGE_USER_DATA_DIR` で変えられる（e2e・持ち運び用）。
- 使えないもの: gRPC のボット・学習済みモデルの対戦相手。

#### LAN に公開（他の PC から参加する）

オフラインモードの「モード → LAN に公開」（または起動時の `--offline --lan`）で、同じネットワークの PC・スマートフォンが**ブラウザで開くだけ**で参加できる。

- 手元のサーバーを `0.0.0.0` の決まったポート `47100`（`LAN_PORT`。使われていたら空いているポート）で待ち受け、画面（`dist/`）もサーバーが配る（`apps/backend/routes/site.ts`、`STATIC_DIR`）。サーバーは別プロセスで asar を読めないので、`dist/` は `asarUnpack` で外に出してある。
- 画面のルート（`/rooms/...` など）は API と同じパスなので、ページの移動（`Accept: text/html`）だけに `index.html` を返す。参加者の接続先は、サーバーが `public/runtime-config.js` の代わりに返す `runtime-config.js`（このページのオリジン）で決まる（`src/config.ts`）。
- 接続先はホストの画面のバーの「LAN に公開中」（`src/components/OfflineBadge.vue`）とメニューの「LAN の接続先を表示」に出る。
- **自動発見（mDNS / DNS-SD）**: LAN に公開しているあいだ、ホストは `_uge._tcp` を広告する（`electron/lanDiscovery.ts`、`bonjour-service`）。別の PC のデスクトップ版はメニューの「モード → LAN のホストを探す…」で見つけ、選んだホストの画面を別のウィンドウで開く（preload を渡さず、セッション `persist:lan-client` を分け、ホストの外へのページの移動・新しいウィンドウを止める）。開く URL は応答を送ってきたアドレス（同じネットワークのホストのアドレス）を先に使う（広告には WSL・VPN などの仮想のアダプターのアドレスも入るため）。ブラウザには mDNS でサービスを探す API が無いので、ブラウザの参加者は今までどおり URL で開く。`bonjour-service` は CommonJS なので main（ESM）にまとめず外に出す（`vite.config.ts`、`packaging.test.ts`）。
- 同じネットワークの誰でも参加できる。知らない人を入れたくない部屋は「プライベートの部屋（PIN で参加）」で作り、対局画面に出る 6 桁の PIN を伝える。共有の Wi-Fi では公開しない。初めて公開するとき、Windows はファイアウォールの許可を求める（許可しないと他の PC から届かない）。
- 参加者のページは http なので secure context ではない。クリップボード・OS の通知は使えない（対局には要らない）。

### Electron のスモークテスト

パッケージ版を起動し、ログイン画面 → 管理画面から拡張機能（SDK の雛形）をインストール → AI 対戦で 1 手指す → 深いルートの再読み込み、まで確かめる（`e2e/electronSmoke.ts`。バックエンドと .ugex はスクリプトが用意する）。Node 22.18+ が要る。CI では `pr-check.yml` の `electron-e2e` ジョブ（Linux、xvfb）が走る。

```bash
VITE_API_BASE_URL=http://127.0.0.1:3123 bun run build:electron --dir   # インストーラを作らず release/<platform>-unpacked だけ
bun run test:electron   # VS Code のターミナルでは ELECTRON_RUN_AS_NODE を外す（スクリプトが外して起動する）
bun run test:electron:offline   # オフラインモード: 同梱のサーバーでゲストとして AI と 1 手（e2e/electronOfflineSmoke.ts）
bun run test:electron:lan       # LAN に公開: 参加者（システムの Chrome）がホストのサーバーを開き、人間同士で 1 手ずつ（e2e/electronLanSmoke.ts）
```

### Content Security Policy

ビルドした `index.html`（ブラウザ版・Electron のパッケージ版）には CSP の `<meta>` が入る（`src/security/csp.ts`、`vite.config.ts` の `uge-csp`。開発サーバーには入れない）。
サーバーから読み込む拡張機能のコードはページでは動かさない（ルールはサンドボックス、盤面は sandbox の iframe）が、組み込みのゲームとページのコード（ライブラリ）に何かあったときのために、
通信してよい先をこのページ・API のサーバー（`VITE_API_BASE_URL`。HTTP と WebSocket、拡張機能のバンドル・画像・音源）・Google Fonts だけにし、
`eval` / `new Function`・インラインのスクリプト・`<object>` を許さない（WebAssembly のコンパイルだけは `'wasm-unsafe-eval'` で許す。iframe は盤面の `board-frame.html` だけ）。これで、トークンを `fetch`・WebSocket・画像・`sendBeacon`・スクリプトの差し込みで外へ送れない
（画面の移動 `location = ...` は CSP では止まらない）。盤面の iframe（`board-frame.html`）には別の、より狭い CSP が入る（WebSocket・他の iframe・フォームの送信を許さない）。

- zod は `new Function` が使えるかを試すので、`public/zod-config.js`（`index.html` から zod より先に読む）で `jitless` にしている。
- 麻雀の `riichi` は点数の足し算に `eval` を使っていたので、パッチ（`patches/riichi@1.2.0.patch`、ルートの `patchedDependencies`）で外している。
- 新しく外のサービス（フォント・CDN など）を使うときは `csp.ts` に足す。足さないと読み込めず、Electron の e2e（`electronSmoke.ts`）が CSP の違反で落ちる。

## 🚀 技術ハイライト

### 1. マルチプラットフォーム対応 (Electron)

同一の Web コードベースから、ブラウザ版とネイティブデスクトップアプリの両方を生成可能です。`vite-plugin-electron` を使用し、Vite の高速な HMR を Electron 開発でも活かしています。

### 2. ネットワーキング

画面とサーバーのやりとりは WebSocket (Socket.io) と REST です。サーバーの **gRPC** は外部のボット・学習済みモデル（`apps/ml` の `serve.py`）などブラウザ以外のクライアント向けで、画面は使いません。

### 3. State Delta パッチ適用

バックエンドから送られてくる **JSON Patch (RFC 6902)** 形式の差分をクライアント側で適用することで、大規模なゲーム状態の更新時も再描画コストと通信量を大幅に削減します。

### 4. 多彩なレンダラー

ゲームの性質に応じた最適な描画手法を提供します。

- **Three.js**: **将棋**, **チェス**, **リバーシ**, **3D 立体リバーシ**, **麻雀** など、実在感のある 3D インタラクション。
- **SVG / Canvas**: 囲碁や 2D ボードゲームでの正確なグリッド描画。
- **Vanilla CSS / DOM**: 大富豪や数独などの直感的なカード・テキスト表現。

### 5. サウンド（効果音 / BGM）

ルールセット・エンジンには一切手を入れず、フロント側だけで「サーバーが適用したアクション + 状態差分 → 効果音」を解決します。

```
extensions/<name>/ui/sound/<type>.ts   defineSoundProfile({ se, bgm, onAction, onStateChange, bgmFor })（@engine/sdk/ui）
        │ defineGameExtension({ ui: { sound: () => import("@engine/ext-<name>/ui/sound/<type>") } })
        ▼
src/sound/useGameSound.ts   画面のライフサイクルでプロファイルをロード、状態更新ごとに評価、BGM 切替
        ├── src/sound/common.ts     全ゲーム共通: 開始 / 自分の手番 / 勝敗（checkWinCondition から自動）
        ├── src/store/sound.ts      音量・ミュート（localStorage）。UI は components/SoundMenu.vue
        ▼
src/sound/SoundDriver.ts    Web Audio: デコードキャッシュ、同時発音制限、クールダウン、BGM、自動再生アンロック
```

- **アクションはサーバーが同梱する**: `state-update` の第 2 引数 / `state-patch` の `action` に「その更新を生んだアクション」が入る（`dispatchAction` 経由のみ。JOIN / START / 離席には付かない）。自分・相手・AI の手がすべて同じ経路で届くので、プロファイルは `onAction(action, prev, next)` の表として書ける。アクションからは分からない結果（流局など）は `onStateChange(prev, next)` で状態差分から拾う。
- **共通音**（`game_start` / `my_turn` / `victory` / `defeat` / `draw` / `game_end`）はプロファイルを書かなくても鳴る。ゲーム側の `se` に同じキーを定義するとそのゲームだけ差し替わる（解決順: ゲーム → 共通）。
- **リプレイ**でも同じプロファイルが使われる（1 手ずつ進んだときだけ。シークでは鳴らさない。BGM は流さない）。
- **音源はリポジトリに含める**（ogg か mp3。今の音源は Kenney の CC0 素材で、出典は各ディレクトリの README）。共通音は `public/sounds/common/README.md`、ゲームの音は拡張機能の `ui/assets/sounds/README.md` のファイル名で置く。ゲームの音は置いたものだけが定義に入り（`import.meta.glob`、同じ名前なら ogg を優先）、置いていない音は鳴らない。共通音が見つからないときは src ごとに 1 回だけ警告して無音（ゲームは止まらない）。
- 効果音は `{ key, delayMs }` で遅らせられる（盤面アニメーションに合わせるため。リバーシの裏返しなど）。
- 画面から直接鳴らしたいときは `useSoundStore().playSE(key)`。
