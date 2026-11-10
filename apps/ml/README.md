# 🧠 apps/ml — 強化学習クライアント (Python)

Universal Game Engine の学習サーバー（[apps/rl-server](../rl-server/README.md)、gRPC `TrainingService` の `Reset` / `Step` / `Simulate`）を使って、ゲーム AI を自己対戦で学習させる Python パッケージです。
**DQN**（Double DQN + 合法手マスク）と **AlphaZero 風**（Policy/Value ネット + MCTS、探索は gRPC `BatchSimulate`）の 2 方式を実装しており、
対応ゲームは **リバーシ**、**将棋**（`shogi`）、**チェス**（`chess`）、**囲碁**（`go`、19 路盤）です。アダプタに形を宣言した拡張機能のゲームは、ゲームごとの定義なしで学習できます（下の「拡張機能のゲームを学習させる」）。学習したモデルは `uge_rl.serve` で実際の対局相手として動かせます。

```
apps/ml/
├── uge_rl/
│   ├── env.py         # 学習サーバーの gRPC を包む Gym 風環境 (GrpcGameEnv)
│   ├── games.py       # ゲームごとの観測エンコーディング (GameSpec)
│   ├── dqn.py         # DQN: Q ネットワーク / リプレイバッファ / DQNAgent
│   ├── train.py       # DQN の学習 CLI
│   ├── az_net.py      # AlphaZero: Policy/Value ネット
│   ├── mcts.py        # AlphaZero: PUCT 探索（BatchSimulate でノード展開）
│   ├── self_play.py   # AlphaZero: 自己対戦を何局も同時に進める（葉を局をまたいで BatchSimulate / NN 推論にまとめる）
│   ├── self_play_pool.py # AlphaZero: 自己対戦を複数のプロセスで回す（--self-play-workers）
│   ├── az_agent.py    # AlphaZero: 自己対戦・学習・対局
│   ├── train_az.py    # AlphaZero の学習 CLI
│   ├── checkpoint.py  # モデルの保存・読み込み (.pt + .json)。format で DQN / AZ を判別
│   ├── evaluate.py    # 評価 CLI（対ランダム勝率）。両方式共通
│   └── serve.py       # 学習済みモデルを実対局の「gRPC External」席の指し手として動かすボットサーバー
├── tests/test_mcts.py  # MCTS のバックアップ規約の単体テスト（サーバー不要。CI では pytest で実行）
├── tests/test_games.py # GameSpec（観測 → NN 入力）の単体テスト
├── proto/             # game.proto から生成した Python スタブ（コミット済み）
├── scripts/gen_proto.py            # proto から Python スタブを再生成
├── scripts/bench_simulate.py       # Simulate / BatchSimulate のスループット計測
├── notebooks/reversi_dqn_colab.ipynb        # Google Colab 用ノートブック (リバーシ DQN)
├── notebooks/reversi_alphazero_colab.ipynb  # Google Colab 用ノートブック (リバーシ AlphaZero)
├── notebooks/shogi_dqn_colab.ipynb          # Google Colab 用ノートブック (将棋 DQN)
├── notebooks/shogi_alphazero_colab.ipynb    # Google Colab 用ノートブック (将棋 AlphaZero)
├── notebooks/chess_dqn_colab.ipynb          # Google Colab 用ノートブック (チェス DQN)
├── notebooks/chess_alphazero_colab.ipynb    # Google Colab 用ノートブック (チェス AlphaZero)
├── notebooks/go_dqn_colab.ipynb             # Google Colab 用ノートブック (囲碁 DQN)
├── notebooks/go_alphazero_colab.ipynb       # Google Colab 用ノートブック (囲碁 AlphaZero)
└── requirements.txt
```

## Google Colab で学習する（推奨）

[notebooks/reversi_dqn_colab.ipynb](./notebooks/reversi_dqn_colab.ipynb)（リバーシ DQN）、[notebooks/reversi_alphazero_colab.ipynb](./notebooks/reversi_alphazero_colab.ipynb)（リバーシ AlphaZero）、[notebooks/shogi_dqn_colab.ipynb](./notebooks/shogi_dqn_colab.ipynb)（将棋 DQN）、[notebooks/shogi_alphazero_colab.ipynb](./notebooks/shogi_alphazero_colab.ipynb)（将棋 AlphaZero）、[notebooks/chess_dqn_colab.ipynb](./notebooks/chess_dqn_colab.ipynb)（チェス DQN）、[notebooks/chess_alphazero_colab.ipynb](./notebooks/chess_alphazero_colab.ipynb)（チェス AlphaZero）、[notebooks/go_dqn_colab.ipynb](./notebooks/go_dqn_colab.ipynb)（囲碁 DQN）、[notebooks/go_alphazero_colab.ipynb](./notebooks/go_alphazero_colab.ipynb)（囲碁 AlphaZero）を Colab で開き、上から順に実行してください。
ノートブックが Colab 内で Bun と学習サーバー（`apps/rl-server`）を起動し、学習済みモデルを **Google Drive** (`MyDrive/UniversalGameEngine/models/`) に保存します。

## 拡張機能のゲームを学習させる

エンジンに組み込まれていないゲーム（別リポジトリの拡張機能）も、`GameDefinition.tensorAdapter` があれば学習できます。**学習側（このパッケージ）にゲームごとの定義は要りません**。アダプタが `spec`（SDK 0.2.2 以降）に形を宣言すれば、学習サーバーが `CreateGame` の応答で伝え、`uge_rl/games.py` の `from_declared` がそれだけでネットワークの入出力を決めます。

```ts
// 拡張機能のアダプタ（IAITensorAdapter）
spec: { actionCount: 27, observationShape: [23, 3, 3] },  // 行動 ID は 0..26。観測は 207 要素 = 23 チャンネル × 3 × 3
```

- `observationShape` が 3 次元 `[チャンネル, 縦, 横]` なら、行優先で並べた画像として CNN（Policy/Value・Q ネット）に渡します。それ以外の形は 1 次元のベクトルとして MLP に渡します。盤全体に敷く特徴量（手番・持ち駒など）は、アダプタが各チャンネルに並べて返します。
- `encodeState` の長さが形と合わない・`encodeLegalActions` の ID が `actionCount` の外のとき、学習サーバーは `Reset` / `Step` をエラーにします。
- 宣言から作ったモデルは、チェックポイントに宣言を残す（`meta.declared`）ので、`evaluate` / `serve` も同じ入出力で復元します。
- 宣言を書かないゲームは、組み込みの個別の定義（リバーシ・将棋・チェス・囲碁）か、汎用のベクトル（`n_actions = obs_dim`）になります。

学習サーバーは起動時に `EXTENSIONS_DIR` のバンドルを読むので、拡張機能をビルドして `dist/` をそこへ置きます。

```bash
# 1. 拡張機能をビルドして、dist/ を EXTENSIONS_DIR の下に置く
cd <拡張機能のリポジトリ> && bunx uge-ext build extensions/<name>
mkdir -p /path/to/ext && cp -r extensions/<name>/dist /path/to/ext/<name>

# 2. 学習サーバー（署名の無いバンドルを読むので手元の開発用。RL_TRUST_EXTENSIONS でネイティブに動かすと速い）
EXTENSIONS_DIR=/path/to/ext EXTENSION_ALLOW_UNSIGNED=true RL_TRUST_EXTENSIONS=true task rl

# 3. 学習（--game は拡張機能のゲームの type）
cd apps/ml && python -m uge_rl.train_az --game <type> --out ../../models/<type>_az.pt
```

盤が小さいゲームは `--channels 32 --blocks 2` のような小さなネットで足ります。

## ローカルで学習する

```bash
# 1. 学習サーバーを起動（gRPC :50052。Redis/MongoDB・認証なし。このマシンの中だけで待ち受ける）
task rl            # = bun run apps/rl-server/server.ts

# 2. Python 環境
cd apps/ml
python -m venv .venv && .venv/Scripts/activate   # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# 3a. DQN の学習（models/reversi_dqn.pt と models/reversi_dqn.json が保存される）
python -m uge_rl.train --game reversi --episodes 2000 --out ../../models/reversi_dqn.pt

# 3b. AlphaZero の学習（1 イテレーション = 自己対戦 N 局 + 勾配更新）
python -m uge_rl.train_az --game reversi --iterations 30 --games-per-iter 20 --simulations 100 --out ../../models/reversi_az.pt

# 3c. 将棋の DQN（task ml:train-shogi と同じ。1 局が長いので --max-moves で引き分け打ち切り）
python -m uge_rl.train --game shogi --episodes 3000 --max-moves 256 --eps-decay-steps 200000 --out ../../models/shogi_dqn.pt

# 3d. 将棋の AlphaZero（task ml:train-az-shogi と同じ）
python -m uge_rl.train_az --game shogi --iterations 30 --games-per-iter 10 --simulations 100 --max-moves 256 --dirichlet-alpha 0.15 --out ../../models/shogi_az.pt

# 3e. チェスの DQN / AlphaZero（task ml:train-chess / ml:train-az-chess と同じ）
python -m uge_rl.train --game chess --episodes 3000 --max-moves 200 --eps-decay-steps 200000 --out ../../models/chess_dqn.pt
python -m uge_rl.train_az --game chess --iterations 30 --games-per-iter 10 --simulations 100 --max-moves 200 --dirichlet-alpha 0.3 --out ../../models/chess_az.pt

# 3f. 囲碁（19 路盤）の DQN / AlphaZero（task ml:train-go / ml:train-az-go と同じ）
python -m uge_rl.train --game go --episodes 3000 --max-moves 600 --eps-decay-steps 200000 --out ../../models/go_dqn.pt
python -m uge_rl.train_az --game go --iterations 30 --games-per-iter 10 --simulations 100 --max-moves 600 --dirichlet-alpha 0.03 --out ../../models/go_az.pt

# 4. 評価（どちらの形式でも同じコマンド。format を見て復元する）
python -m uge_rl.evaluate --checkpoint ../../models/reversi_az.pt --games 100

# 5. MCTS の単体テスト（サーバー不要。CI と同じコマンド。pip install pytest が必要。pytest なしなら python -m tests.test_mcts）
python -m pytest tests -q
```

主なオプション（DQN: `python -m uge_rl.train --help`）:

| オプション                      | 既定値                  | 説明                                                         |
| ------------------------------- | ----------------------- | ------------------------------------------------------------ |
| `--episodes`                    | 2000                    | 自己対戦のエピソード数                                       |
| `--out`                         | `models/reversi_dqn.pt` | 保存先                                                       |
| `--resume PATH`                 | –                       | チェックポイントから再開                                     |
| `--train-every`                 | 4                       | 環境ステップ何回ごとに勾配更新するか（CPU では大きめが速い） |
| `--eval-every` / `--eval-games` | 200 / 20                | 対ランダム評価の頻度と対局数                                 |
| `--eps-decay-steps`             | 50000                   | ε-greedy の減衰ステップ数                                    |

主なオプション（AlphaZero: `python -m uge_rl.train_az --help`）:

| オプション                | 既定値 | 説明                                                                                          |
| ------------------------- | ------ | --------------------------------------------------------------------------------------------- |
| `--iterations`            | 30     | イテレーション数                                                                              |
| `--games-per-iter`        | 20     | 1 イテレーションの自己対戦局数                                                                |
| `--no-state-handles`      | –      | 自己対戦の局面を学習サーバーに覚えさせず、局面の JSON を毎回往復させる（比較・切り分け用）    |
| `--parallel-games`        | 16     | 自己対戦を同時に進める局数。全部の局の葉を 1 回の `BatchSimulate` / NN 推論にまとめる（下記） |
| `--self-play-workers`     | 1      | 自己対戦のプロセスの数。各プロセスが `--parallel-games` 局ずつ進める（下記）                  |
| `--simulations`           | 100    | 自己対戦時の 1 手あたり探索回数                                                               |
| `--sim-batch`             | 16     | 1 回の `BatchSimulate` で展開する葉の数（大きいほど RPC が減る）                              |
| `--train-steps-per-iter`  | 200    | 1 イテレーションの勾配更新回数                                                                |
| `--eval-simulations`      | 25     | 評価・対局時の探索回数                                                                        |
| `--temp-moves`            | 10     | 序盤この手数までは温度 1 でサンプリング（以降 argmax）                                        |
| `--max-moves`             | 0      | 1 局の手数上限（0 = 無制限）。超えたら引き分けとして打ち切る                                  |
| `--dirichlet-alpha`       | 0.3    | ルートノイズの Dirichlet α（合法手が多い将棋は 0.15 程度、19 路の囲碁は 0.03、チェスは 0.3）  |
| `--channels` / `--blocks` | 64 / 4 | ResNet の幅と深さ                                                                             |

`--max-moves` は DQN（`train.py`）と `evaluate.py` にもあります（評価時は省略するとチェックポイントの設定を使う）。

### 自己対戦を同時に進める（`--parallel-games`）

自己対戦は `--parallel-games` 局の木を並べて同時に進めます（`uge_rl/self_play.py`）。1 回のループで全部の局の葉（1 局あたり `--sim-batch` 個）を
1 回の `BatchSimulate` と 1 回の NN 推論にまとめるので、学習サーバーの Worker と GPU のバッチ推論が遊びにくくなります。
1 本の木の探索（`--sim-batch` 個ずつ virtual loss 付きで選ぶ・1 手あたり `--simulations` 回）は 1 局ずつのときと同じなので、探索の質は変わりません。
全部の局が同じネットで指します（ネットの更新はイテレーションの間だけ）。`--games-per-iter` を `--parallel-games` の倍数にすると、イテレーションの終わりに局が減って遊ぶ時間が少なくなります。

計測（16 論理 CPU のローカル機。NN 推論をほぼゼロの時間に置き換えた、GPU に近い条件。1 手 100 回の探索、`--sim-batch 32`、sims/s）:

| ゲーム   | 1 局ずつ | `--parallel-games 16` |
| -------- | -------- | --------------------- |
| 将棋     | 2,453    | 3,666                 |
| リバーシ | 5,607    | 8,414                 |

上の表は局面の JSON を毎回往復させる方式（`--no-state-handles`）の値です。既定では、自己対戦の局面を学習サーバーに覚えさせて番号だけをやりとりします
（[apps/rl-server](../rl-server/README.md) の「局面の番号」）。1 局ごとにグループを作り、1 手指すたびに選ばなかった手の先の局面を捨て、局が終わったらグループごと捨てます。
学習サーバーの Worker が落ちて局面が失われた局は、最初から指し直します。

| ゲーム・同時に進める局数 | 局面の JSON（`--no-state-handles`） | 局面の番号（既定） |
| ------------------------ | ----------------------------------- | ------------------ |
| 将棋・16 局              | 3,702                               | 6,439              |
| 将棋・64 局              | 3,977                               | 5,849              |
| リバーシ・16 局          | 8,700                               | 9,397              |

将棋は 1 件あたりの局面（中盤で約 7 KB。`positionHistory` などが手数とともに増える）の往復が無くなった分だけ速くなります。リバーシは局面が小さく、Python 側の探索の処理（1 コア）が詰まりなので、あまり変わりません。
1 局だけ（`--parallel-games 1`）なら JSON の方が少し速い（1 局の局面は 1 つの Worker で計算するため）。評価・`serve.py` の探索は局面の JSON の経路のままです。

### 自己対戦を複数のプロセスで回す（`--self-play-workers`）

1 つのプロセスの中では、木探索（葉を選ぶ・バックアップ）が Python の 1 コアで動きます。CPU が多いマシン（Colab の GPU ランタイムなど）では、
`--self-play-workers N` で自己対戦のプロセスを N 個立て、1 イテレーションの局を分けて同時に回します（`uge_rl/self_play_pool.py`）。

- プロセスは最初のイテレーションで 1 回だけ立て（spawn）、学習が終わるまで使い回す
- 各プロセスは自分で学習サーバーに繋ぎ、自分のネットを同じ device（GPU）に載せる。イテレーションごとに親の重みを受け取ってから指す
- 学習（勾配の更新）・評価は親のプロセスだけで行う
- 学習サーバーの Worker（`RL_SIM_WORKERS`、既定 論理 CPU の半分）と CPU を分け合うので、合計が論理 CPU の数を大きく超えないようにする

計測（16 論理 CPU のローカル機・学習サーバーの Worker 8。NN 推論をほぼゼロの時間に置き換え、`--parallel-games 16`・1 手 100 回の探索・`--sim-batch 32`、sims/s）:

| ゲーム   | 1 プロセス | 2 プロセス | 4 プロセス |
| -------- | ---------- | ---------- | ---------- |
| リバーシ | 13,205     | 23,168     | 35,266     |
| 将棋     | 7,009      | 9,304      | 11,276     |

リバーシはほぼプロセスの数に比例して伸びます。将棋は学習サーバー側（このマシンでは約 11,000 sims/s）が上限になります。

Colab の GPU ランタイム（48 論理 CPU・RTX PRO 6000、学習サーバーの Worker 24。GPU のネット 64ch × 4 ブロックで推論、条件は上と同じ、sims/s）:

| ゲーム   | 1 プロセス | 4 プロセス | 8 プロセス | 12 プロセス | 16 プロセス |
| -------- | ---------- | ---------- | ---------- | ----------- | ----------- |
| リバーシ | 30,413     | 91,829     | 152,728    | 181,149     | 188,792     |
| 将棋     | 16,339     | 44,973     | 56,917     | 59,974      | 67,098      |

このランタイムでは 8〜12 プロセスあたりで伸びが鈍ります（CPU を学習サーバーの Worker と分け合うため）。

## 学習済みモデルと対局する（`serve.py`）

学習したモデルを、フロントエンドで作った部屋の **☁️ gRPC External (`grpc_bot`)** 席の指し手として動かします。

```bash
task dev                                   # ゲームサーバー + フロントエンド（DB なしなら task dev:memory とフロントの bun dev）
task rl                                    # 学習サーバー。AlphaZero の木探索（Simulate）に使う。探索しないなら不要
cd apps/ml && python -m uge_rl.serve --checkpoint ../../models/shogi_az.pt \
  --username <ボット用アカウント> --password <パスワード> --sim-address localhost:50052   # ≒ task ml:serve
```

ゲームサーバーには Simulate が無い（学習用の無認証の API は学習サーバーだけにある）ので、木探索は `serve` と同じマシンで動かした学習サーバーで行います。
探索に渡す局面はボット視点でマスクされたもの（`WaitForTurn` の `state_json`）なので、完全情報ゲームならそのまま読めます。

フロントエンドで将棋の「カスタムマッチ」→ 相手を **☁️ gRPC External** にして部屋を作ると、`serve` が
`GET /rooms/<game_type>`（要ログイン）で `grpc_bot` の席を見つけ、gRPC `WaitForTurn` で手番を待ち、モデルで選んだ手を `SubmitTurn` で指します。
同じゲーム種別の部屋なら何部屋でも同時に担当します（思考は 1 局ずつ直列）。

| オプション                  | 既定値                                      | 説明                                                                                                                                                         |
| --------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--checkpoint`              | –                                           | `.pt`（`game_type` はチェックポイントから読む）                                                                                                              |
| `--address`                 | `localhost:50051`                           | ゲームサーバーの gRPC                                                                                                                                        |
| `--tls` / `--tls-ca <PEM>`  | 環境変数 `UGE_GRPC_TLS` / `UGE_GRPC_TLS_CA` | ゲームサーバーの gRPC に TLS で繋ぐ（サーバーの `GRPC_TLS_CERT` / `GRPC_TLS_KEY`）。`--tls-ca` は自己署名の証明書の CA。このマシンの外へ平文で繋ぐと警告する |
| `--sim-address`             | 環境変数 `UGE_SIM_ADDRESS`                  | 木探索に使う学習サーバーの gRPC（例 `localhost:50052`）。無ければ探索せず policy head の argmax                                                              |
| `--http`                    | `http://localhost:3000`                     | ゲームサーバーの HTTP（部屋一覧の取得・ログイン）                                                                                                            |
| `--simulations`             | チェックポイントの設定                      | AlphaZero の探索回数（`--sim-address` があるとき）。`0` で policy head の argmax（探索なし）                                                                 |
| `--game-id`                 | –                                           | 指定した部屋だけを担当する                                                                                                                                   |
| `--username` / `--password` | 環境変数 `UGE_USERNAME` / `UGE_PASSWORD`    | ボット用アカウント。gRPC External 席を担当するときに必須（`bot_` で始まる名前は登録できない）                                                                |
| `--bot-token`               | 環境変数 `UGE_BOT_TOKEN`                    | **登録済みボット**のトークン（`ugeb_...`）。指定すると ServeBot モード（下記）で動く                                                                         |
| `--evaluate`                | –                                           | 登録済みボットとして局面の評価の依頼も受け付ける（リプレイの解析の評価器。下記）                                                                             |

ゲームサーバーは gRPC にも認証を要求します（トークンなしで通る経路はありません）。
`serve` はボット用アカウント（フロントの「アカウント登録」か `POST /auth/register` で作る）で `POST /auth/login` してトークンを得て、全 RPC に
`authorization: Bearer <token>` を付けます（`uge_rl/auth.py`。期限切れで `UNAUTHENTICATED` になれば再ログイン）。
自前のクライアントを書くときは `serve.py` の `connect_game_service(address, login(http_base, user, password))` を使ってください（学習サーバーの `GrpcGameEnv` は無認証）。

### 登録済みボットとして動かす（`--bot-token`）

フロントの「ボット」画面（または `POST /bots`）でボットを登録するとボットトークンが 1 回だけ表示されます。それを渡すと `serve` は部屋一覧をポーリングせず、gRPC `ServeBot` ストリーム 1 本でこのボットが着席した**全部屋**の手番（`BotTurn`: `game_id` / `game_type` / `player_id` / 観測 / 合法手 / 局面）を受け取り、`SubmitTurn` で指します。

```bash
UGE_BOT_TOKEN=ugeb_... python -m uge_rl.serve --checkpoint ../../models/shogi_az.pt
```

- ストリームが生きている間はオンライン扱いになり、部屋作成画面の選択肢に出ます（公開ボットなら誰でも、非公開なら所有者だけ）。
- 切れると猶予（既定 60 秒）の後に着席中の部屋から離席（対局中なら敗北）させられるので、`serve` は自動で再接続します。トークンが無効（`UNAUTHENTICATED` / `PERMISSION_DENIED`）なら終了します。
- 1 プロセスは 1 つのチェックポイント = 1 ゲーム種別を担当します。ボットを複数のゲームに登録した場合、別のゲームの手番はスキップされる（ログに出る）ので、担当できるゲームだけ登録してください。
- 同時対局数に上限はありません（思考は 1 局ずつ直列）。

AlphaZero の木探索はここでも `--sim-address`（同じマシンの学習サーバー）があるときだけ行い、無ければ探索なし（policy head の argmax）で指します。

### リプレイの解析の評価器にする（`--evaluate`）

`--bot-token` に `--evaluate` を足すと、ボットは `ServeBot` を `accept_evaluations` 付きで開き、手番に加えて**局面の評価**の依頼も受け取ります。リプレイ画面の「AI で解析する」の評価器にこのボットを選べるようになります（評価を受け付けて待ち受けている間だけ、選択肢に出ます）。

```bash
UGE_BOT_TOKEN=ugeb_... python -m uge_rl.serve --checkpoint ../../models/reversi_az.pt --evaluate --sim-address localhost:50052
```

- 依頼は `BotTurn` に `evaluation_id` が付いて届きます（`game_id` は空、`player_id` は評価する視点 = 局面で手番のプレイヤー、観測・合法手・局面は実対局の手番と同じ形）。指さずに `SubmitEvaluation(evaluation_id, action_ids, values, visits)` で答えます。
- 値は**手番のプレイヤーから見た期待結果を 勝ち 1 / 引き分け 0.5 / 負け 0 の範囲**にしたもの（内蔵 AI の評価と同じ尺度）。`uge_rl/evaluation.py` が学習の尺度（-1〜1）から `(v + 1) / 2` で写します（報酬の引き分けは 0.5 なので、0.75 になる近似）。
  - AlphaZero: 木探索の根の辺ごとの Q と訪問回数（一度も訪れなかった手は返さない）。**探索が要る**ので `--sim-address` が無いと `error` で断ります。
  - DQN: 合法手ごとの Q 値（visits は 1）。
- 評価できないとき（学習サーバーが無い・別のゲーム）は `error` に理由を入れて返します。ゲームサーバーは答えを `BOT_EVALUATION_TIMEOUT_MS`（既定 30 秒）待ち、答えが無い・`error` ならその解析を打ち切ります。
- 自前のボットで評価器になるなら、同じ RPC（`ServeBotRequest.accept_evaluations` / `BotTurn.evaluation_id` / `SubmitEvaluation`）を実装してください。
  DQN のチェックポイントは常に探索なし（Q 値の argmax）です。

## モデルの保存形式

`save_checkpoint()` は 1 つの `.pt` に `model_state`（state_dict）と `meta` を保存し、同名の `.json` にもメタ情報を書き出します。

```python
from uge_rl.checkpoint import load_checkpoint
agent, meta = load_checkpoint("models/reversi_dqn.pt")
action_id = agent.greedy(obs, legal_action_ids)   # obs: サーバーの state_tensor
```

`meta` には `format`（`uge-rl/dqn/v1` / `uge-rl/az/v1`）, `game_type`, `obs_dim`, `obs_shape`, `n_actions`, `arch`, `config`, `eval_history`, `git_commit` などが入ります。どちらのエージェントも `select_action(obs, legal, state_json, player_id, env)` で手を返すので、評価コードは共通です。

## 木探索用 API（Simulate）

`GrpcGameEnv.simulate()` / `simulate_batch()` は、セッションの実局面に触れずに「任意の局面に 1 手適用した結果」を返します（MCTS などの木探索用）。局面は `reset()` / `step()` 後の `env.state_json`（または各 `StepResult.state_json`）をそのまま渡します。中身を解釈する必要はありません。

```python
obs, legal, active = env.reset()
root = env.state_json
children = env.simulate_batch([(root, active[0], int(a)) for a in legal])  # 全合法手を一括展開
for res in children:
    assert res.ok, res.error          # 不正な手は例外ではなく res.error で返る
    res.state_json, res.obs, res.legal_actions, res.reward, res.done
```

スループットの目安（16 論理 CPU のローカル機、`python scripts/bench_simulate.py`）: 将棋で単発 ≈ 300〜400 sims/s、`simulate_batch` x16 ≈ 4,800、x256 ≈ 11,000 sims/s。学習サーバーは `BatchSimulate` を Worker に分けて並列に計算する（[apps/rl-server](../rl-server/README.md) の「Simulate の並列化」）ので、木探索では展開するノードをまとめて `simulate_batch` に渡し（`--sim-batch`）、自己対戦を複数のプロセスで回すと CPU を使い切れます（`bench_simulate.py --clients 4` で確かめられる）。

## 学習の仕組み

### AlphaZero 風（`train_az.py`）

- **探索 (`mcts.py`)**: PUCT。葉を `sim-batch` 個まとめて選び（virtual loss で重複を抑制）、1 回の `BatchSimulate` で展開、1 回の NN 推論で評価してバックアップする。部分木は次の手に再利用。ルートには Dirichlet ノイズ
- **符号規約**: `Node.player` はそのノードの手番。NN の value と obs はその視点。終局ノードは「最後に指した側」を `player` とし、その視点の報酬を value に持つ。バックアップは経路上の各ノードで `player` が一致すれば `+v`、違えば `-v`（パスがあっても正しく動く）
- **自己対戦 (`az_agent.py`)**: 局面は `Simulate` の結果だけで進める（`Step` は使わない）。各局面の (obs, 訪問回数分布 π, 手番) を記録し、終局後に手番視点の結果 z を付けてバッファへ
- **学習**: `loss = CE(π, policy logits[合法手のみ]) + MSE(z, value)`
- **対局 (`select_action`)**: ノイズなし・温度 0 で `eval_simulations` 回探索して最善手
- **手数上限 (`max_moves`)**: 超えた自己対戦は引き分け（全局面の z = 0）として打ち切る。将棋のように弱いうちは終局しないゲームで使う

### DQN（`train.py`）

- サーバーの `Step` は「次に行動するプレイヤー視点」の観測と合法手を返すので、1 つの Q ネットワークで両者を担当します。
- TD ターゲットはネガマックス形式: `y = r + γ · sign · max_a' Q_target(s', a')`（`sign = -1` 相手番 / `+1` パスで自分の番）。
- 終局時は、最後に指した側に `r`、その相手の最後の遷移に `-r` を書き戻します（引き分けは 0）。
- 観測: 8×8 の `{自分=+1, 相手=-1, 空=0}` → `(2, 8, 8)` プレーン → 小さな CNN → 64 個の Q 値。合法手以外は `-inf` でマスク。

### 将棋の観測と行動（`ShogiTensorAdapter` / `games.py`）

- **観測（95 要素）**: 自分視点の盤面 81 マス（後手は 180 度回転。自分の駒 = +駒種 1〜14、相手の駒 = -駒種）+ 自分の持ち駒 7 枠 + 相手の持ち駒 7 枠（歩 香 桂 銀 金 角 飛の枚数）。
  `games.py` で駒種ごとの one-hot 28 プレーン + 持ち駒枚数（上限で正規化）を盤全体に敷いた 14 プレーン = `(42, 9, 9)` に展開する。
- **行動（2187 通り）**: `移動先マス（自分視点）× 27 + 種別`。種別は 0-9 が移動方向（上, 左上, 右上, 左, 右, 下, 左下, 右下, 桂左, 桂右）、10-19 が同方向 + 成り、20-26 が持ち駒を打つ（歩〜飛）。
  移動元は「移動先から方向を逆にたどって最初にある駒」なので符号化は合法手と 1 対 1（dlshogi と同じ方式）。投了・入玉宣言は行動空間に含めない。
- 終局はサーバーの `ShogiRuleset`（詰み・千日手・連続王手）に従う。弱いうちは終局しないので `--max-moves` で引き分け打ち切りにする。

### チェスの観測と行動（`ChessTensorAdapter` / `games.py`）

- **観測（71 要素）**: 自分視点の盤面 64 マス（黒は上下反転。180 度回転ではないので、キングサイド / クイーンサイドの左右が白と揃う。自分の駒 = +駒種 1〜6 = P N B R Q K、相手の駒 = -駒種）+ キャスリング権 4（自分 K / 自分 Q / 相手 K / 相手 Q）+ アンパッサンの対象マス 1（自分視点の index、なければ -1）+ 50 手ルールのカウンタ 1 + 現局面の同形回数 1。
  `games.py` で駒種ごとの one-hot 12 プレーン + キャスリング権・カウンタ（正規化）を盤全体に敷いた 6 プレーン + アンパッサンの one-hot 1 プレーン = `(19, 8, 8)` に展開する。
- **行動（1792 通り）**: `移動先マス（自分視点）× 28 + 種別`。種別は 0-7 が移動方向（上, 左上, 右上, 左, 右, 下, 左下, 右下。ポーンの前進・捕獲、キャスリング（キングが横 2 マス）も含む）、8-15 がナイトの 8 方向、16-27 がポーンの昇格（方向 上/左上/右上 × 駒種 Q/R/B/N）。
  移動元は将棋と同じく「移動先から方向を逆にたどって最初にある駒」（ナイト・昇格は 1 マス手前）なので合法手と 1 対 1。投了は行動空間に含めない。
- 終局はサーバーの `ChessRuleset`（チェックメイト・ステイルメイト・50 手ルール・三回同形・駒不足）に従う。ランダムに近いうちは長引くので `--max-moves` で引き分け打ち切りにする。

### 囲碁の観測と行動（`GoTensorAdapter` / `games.py`）

- **観測（2N + 2 要素。N = 盤のサイズ²、19 路盤なら 724）**: 自分視点の現在の盤面 N（自分の石 = +1、相手の石 = -1、空 = 0。白番から見ると符号反転。盤は対称なので回転はしない）+ 直前に石が置かれる前の盤面 N（同じ符号規約。開始直後は全 0。コウの禁止点や最後の着手位置が分かる）+ 連続パス数 1（0 か 1。1 なら自分がパスすると終局）+ 自分視点のコミ 1（黒なら -komi、白なら +komi。自分の色も兼ねる）。
  `games.py` は観測次元から盤のサイズを求め、自分の石 / 相手の石 / 直前の自分の石 / 直前の相手の石の 4 プレーン + パス数・コミ（/10）・定数 1 を盤全体に敷いた 3 プレーン = `(7, size, size)` に展開する。
- **行動（N + 1 通り。19 路盤なら 362）**: 打つ点の `index`（`y * size + x`）、`N` がパス。投了は行動空間に含めない。
- 終局はサーバーの `GoRuleset`（2 連続パス → Tromp-Taylor 集計 + コミ。自殺手と positional superko は合法手から除かれる）に従う。弱いうちはパスを覚えるまで長引くので `--max-moves` で引き分け打ち切りにする。盤は 19 路に固定（`GoRuleset` の既定。部屋作成の options で変えられない）で、コミは `CreateGame` の options（`komi`）で決まる。学習スクリプトはサーバーの既定（コミ 6.5）を使う。

## 別のゲームを学習させるには

1. ゲームの拡張機能（`extensions/<name>/ai/`）に `IAITensorAdapter`（`@engine/sdk`）を実装し、`GameDefinition.tensorAdapter` に付ける（`@engine/extension-host` が登録する）
2. `uge_rl/games.py` に `GameSpec`（観測 → NN 入力の整形、行動数）を追加する（未登録ゲームは 1 次元ベクトル + MLP、行動数 = 観測次元で動く）
3. `python -m uge_rl.train --game <game_type>`（学習したモデルは `uge_rl.serve` でそのまま対局相手になる）

## proto を変更したとき

```bash
pip install grpcio-tools
python apps/ml/scripts/gen_proto.py
```
