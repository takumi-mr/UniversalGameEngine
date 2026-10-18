# 🧠 apps/rl-server — 強化学習の環境サーバー

強化学習（[apps/ml](../ml/README.md)）のための gRPC サーバーです。`packages/shared/network/game.proto` の **`TrainingService`** を提供します。

- `CreateGame(game_type, options_json)` → `game_id`: 環境を作る。options はゲームの部屋作成の設定（`createOptions`）と `clientSeed` だけを通す
- `Reset(game_id, player_ids?)`: 新しい局を始める（全席に着席させて `PLAYING`）。観測・合法手は `active_players[0]` 視点
- `Step(game_id, player_id, action_id)`: 1 手指す。観測・合法手は次に行動するプレイヤー視点、`reward` は手を指した `player_id` 視点（勝 1 / 負 -1 / 引分 0.5、終局時のみ）
- `Simulate` / `BatchSimulate`: 渡した局面（`state_json`）に 1 手適用する（木探索用。環境に触れない。失敗は `error` フィールド）
- `CloseGame(game_id)`: 環境を捨てる
- `RegisterStates` / `SimulateHandles` / `GetStates` / `ReleaseStates`: 局面を学習サーバーに覚えさせ、番号（handle）だけをやりとりする木探索（下記「局面の番号」）

環境の中身（報酬・観測の視点の規則、組み込みの `JOIN` / `START` での着席）は `packages/shared/rl/RlEnvironment.ts` にあり、このパッケージは gRPC の殻（`grpc-server.ts`）・環境の置き場所（`envStore.ts`）・Simulate の並列化（`simPool.ts`）です。

## Simulate の並列化（Worker）

`BatchSimulate` は Worker（Bun の Web Worker、`sim-worker.ts`）に分けて並列に計算します。ゲームサーバーには無い、学習サーバーだけの仕組みです。

- 届いた `BatchSimulateRequest` は **protobuf のバイト列のまま** 受け取り（`grpc-server.ts` で `BatchSimulate` だけ読み書きを差し替えてある）、`items` の区切り（`wire.ts` の `itemRanges`）で切り分けて Worker に渡します。1 件ずつの読み込み・適用・書き出しは Worker が行い、メインスレッドは返ってきたバイト列を順番どおりに連結するだけです（メインスレッドで読み書きすると、そこが詰まって Worker を増やしても速くならなかったため）。通信の形は proto のままなので、クライアントからは区別できません。
- 1 つの Worker に渡すまとまりは `RL_SIM_MIN_CHUNK` 件より小さくしません。複数のクライアントから同時に来たら、抱えている件数の少ない Worker から使います。
- Worker が落ちたら、その Worker に渡していた分をメインスレッドで計算し直して返し、Worker を立て直します。
- 各 Worker は起動時に組み込みのゲームと `EXTENSIONS_DIR` を自分で読み込みます（起動に数秒かかる）。
- 1 件だけの `Simulate` は Worker を通さずメインスレッドで計算します（やりとりの方が重いため）。木探索では展開する葉をまとめて `BatchSimulate` に渡してください。

計測（16 論理 CPU の Windows 機、`apps/ml/scripts/bench_simulate.py`、sims/s）:

| ゲーム・Batch                 | Worker なし（`RL_SIM_WORKERS=0`） | Worker 8（既定） |
| ----------------------------- | --------------------------------- | ---------------- |
| 将棋 x16・1 クライアント      | 2,894                             | 4,766            |
| 将棋 x256・1 クライアント     | 3,374                             | 11,324           |
| 将棋 x16・4 クライアント      | 2,824                             | 8,257            |
| 将棋 x256・4 クライアント     | 3,248                             | 10,246           |
| リバーシ x256・1 クライアント | 9,403                             | 21,107           |

gRPC を通さずに Worker だけを測ると、将棋 x64 を 8 本同時に投げて 4,474 → 19,013 sims/s（Worker 8）まで伸びます。gRPC を通した値がそこまで届かないのは、Bun の HTTP/2 の受け答えがメインスレッドで動くためです。Worker は 12 以上にすると、かえって遅くなりました（物理コアの数を超えるため）。

## ゲームサーバー（apps/backend）との違い

|          | ゲームサーバー（apps/backend）                           | 学習サーバー（apps/rl-server）               |
| -------- | -------------------------------------------------------- | -------------------------------------------- |
| 用途     | 人が遊ぶ対局・ボットの対局（`GameService`）              | 自己対戦の学習・木探索（`TrainingService`）  |
| 状態     | ストア（Redis / MongoDB）が正本。複数インスタンス        | プロセスのメモリだけ。使われない環境は消える |
| 認証     | すべての経路で必須                                       | なし                                         |
| 局面     | 閲覧者ごとにマスクして配る                               | マスクなし（`state_json` は完全な状態）      |
| 待ち受け | 公開する                                                 | 既定で `127.0.0.1`（このマシンの中だけ）     |
| ゲーム   | 組み込み + `EXTENSIONS_DIR` + 管理画面からのインストール | 組み込み + `EXTENSIONS_DIR`                  |

無認証でマスクなしの局面を返すので、**外部に公開しない**でください。2 つのサーバーは互いに import しません（eslint が禁止します）。共通の部品は `@engine/shared` に置きます。

学習済みモデルを実際の対局に出すとき（`uge_rl.serve`）は、手番の受け取り・着手はゲームサーバーに認証つきで繋ぎ、AlphaZero の木探索（`Simulate`）だけを同じマシンで動かした学習サーバーに投げます（`--sim-address`）。

## 局面の番号（RegisterStates / SimulateHandles / GetStates / ReleaseStates）

`Simulate` / `BatchSimulate` は局面の JSON を毎回往復させます。将棋の中盤では 1 件あたり約 7 KB（初期局面の 8 倍。`positionHistory` などが手数とともに増える）あり、これが速さを決めていました。
局面の番号の経路では、局面は学習サーバーが覚えておき（`stateStore.ts`）、クライアントとは番号だけをやりとりします。クライアント（Python）はもともと局面の中身を読まないので、番号を持つだけで足ります。

- **局面を持つのはサーバーだけ**。局面はオブジェクトのまま Worker の表に置き、JSON にしない（往復の通信も、毎回の読み込み・書き出しも無い）
- **グループ**: 局面はクライアントが決めるグループ（1 局分の探索など）にまとめる。1 つのグループは 1 つの Worker に置き、新しいグループは受け持ちの少ない Worker に置く。適用後の局面は元の局面と同じグループに入る
- **番号** = (起動ごとの ID × 64 + 表の持ち主) × 2^35 + 通し番号（2^53 未満）。番号は必ずサーバーが発行し、使い回さない。表の持ち主が入っているので、番号ごとに局面のある Worker へ送れる。Worker を立て直すと起動ごとの ID が変わるので、前の番号は別の局面ではなく「無い番号」になる
- **捨てる**: `ReleaseStates` で番号・グループごとに捨てる。呼ばれずに残ったグループは `RL_STATE_IDLE_MS`（既定 10 分）使われなければ捨てる
- **失われた局面**（捨てた・Worker が落ちた・しばらく使われなかった）は、結果の `error` が `STATE_NOT_FOUND` で始まる。別の局面を指すことはない。番号から局面は作り直せないので、クライアントがやり直す（Python の自己対戦はその局を最初から指し直す）
- 終局した局面は覚えない（番号 0）
- `GetStates` で番号の局面を JSON で取り出せる（デバッグ・記録用）

`Simulate` / `BatchSimulate`（局面の JSON の経路）はそのまま残してある。ゲームサーバーから JSON で届く局面を読む `serve.py`・評価の探索は JSON の経路を使う。

1 つのグループは 1 つの Worker で計算するので、1 局だけの探索では JSON の経路より少し遅い（`BatchSimulate` は 1 回分を Worker に分けられる）。何局も同時に進める自己対戦（`--parallel-games`）で使う経路。

## 起動

```bash
task rl                     # = bun run apps/rl-server/server.ts（gRPC :50052）
cd apps/rl-server && bun dev  # 保存すると再起動する
```

| 環境変数              | 既定                                | 説明                                                                                                                |
| --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `RL_GRPC_PORT`        | `50052`                             | gRPC のポート（ゲームサーバーの 50051 と並べて動かせるように別にしてある）                                          |
| `RL_GRPC_HOST`        | `127.0.0.1`                         | 待ち受けるアドレス。別のマシン・コンテナから繋ぐときだけ変える                                                      |
| `RL_ENV_IDLE_MS`      | `600000`（10 分）                   | 使われない環境を捨てるまでの時間                                                                                    |
| `RL_MAX_ENVS`         | `4096`                              | 同時に持てる環境の数。超えると `CreateGame` が `RESOURCE_EXHAUSTED`                                                 |
| `RL_SIM_WORKERS`      | 論理 CPU の数の半分                 | `BatchSimulate` を計算する Worker の数。`0` ならメインスレッドだけ。同じマシンで PyTorch も CPU を使うなら減らす    |
| `RL_STATE_IDLE_MS`    | `600000`（10 分）                   | 局面の番号で覚えたグループを、使われないまま残しておく時間                                                          |
| `RL_SIM_MIN_CHUNK`    | `4`                                 | 1 つの Worker に渡す局面の最小の件数                                                                                |
| `EXTENSIONS_DIR`      | `<リポジトリ>/installed-extensions` | ビルド済みの拡張機能（ゲームサーバーと同じ形式）。起動時に読む（Worker も）                                         |
| `RL_TRUST_EXTENSIONS` | `false`                             | `true` で `EXTENSIONS_DIR` のバンドルをサンドボックスに入れず、ネイティブで動かす（下の「拡張機能のゲームの速さ」） |

テンソルアダプタ（`GameDefinition.tensorAdapter`）の無いゲームは `CreateGame` が `UNIMPLEMENTED` を返します。

### 拡張機能のゲームの速さ（`RL_TRUST_EXTENSIONS`）

エンジン（`UniversalEngine`）と組み込みのゲームはいつもネイティブで動きます。`EXTENSIONS_DIR` に置いたバンドルのルールは、ゲームサーバーと同じく
既定ではサンドボックス（[@engine/extension-sandbox](../../packages/extension-sandbox/README.md)。QuickJS）の中で動くので、`BatchSimulate` がネイティブより 5〜10 倍遅くなります。
中身を確かめた、自分で置いたバンドルだけなら `RL_TRUST_EXTENSIONS=true` でネイティブに読めます（メインスレッドと Simulate の Worker の両方）。
その場合バンドルのコードはこのプロセスの権限で何でもでき、1 回の呼び出しの時間・メモリの上限もかかりません。`manifest.files` のハッシュの確認は同じく行います。

## テスト

```bash
bun test apps/rl-server     # ルートの bun run test にも含まれる
```
