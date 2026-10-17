# 🧠 apps/rl-server — 強化学習の環境サーバー

強化学習（[apps/ml](../ml/README.md)）のための gRPC サーバーです。`packages/shared/network/game.proto` の **`TrainingService`** を提供します。

- `CreateGame(game_type, options_json)` → `game_id`: 環境を作る。options はゲームの部屋作成の設定（`createOptions`）と `clientSeed` だけを通す
- `Reset(game_id, player_ids?)`: 新しい局を始める（全席に着席させて `PLAYING`）。観測・合法手は `active_players[0]` 視点
- `Step(game_id, player_id, action_id)`: 1 手指す。観測・合法手は次に行動するプレイヤー視点、`reward` は手を指した `player_id` 視点（勝 1 / 負 -1 / 引分 0.5、終局時のみ）
- `Simulate` / `BatchSimulate`: 渡した局面（`state_json`）に 1 手適用する（木探索用。環境に触れない。失敗は `error` フィールド）
- `CloseGame(game_id)`: 環境を捨てる

環境の中身（報酬・観測の視点の規則、組み込みの `JOIN` / `START` での着席）は `packages/shared/rl/RlEnvironment.ts` にあり、このパッケージは gRPC の殻（`grpc-server.ts`）と環境の置き場所（`envStore.ts`）だけです。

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

## 起動

```bash
task rl                     # = bun run apps/rl-server/server.ts（gRPC :50052）
cd apps/rl-server && bun dev  # 保存すると再起動する
```

| 環境変数         | 既定                                | 説明                                                                       |
| ---------------- | ----------------------------------- | -------------------------------------------------------------------------- |
| `RL_GRPC_PORT`   | `50052`                             | gRPC のポート（ゲームサーバーの 50051 と並べて動かせるように別にしてある） |
| `RL_GRPC_HOST`   | `127.0.0.1`                         | 待ち受けるアドレス。別のマシン・コンテナから繋ぐときだけ変える             |
| `RL_ENV_IDLE_MS` | `600000`（10 分）                   | 使われない環境を捨てるまでの時間                                           |
| `RL_MAX_ENVS`    | `4096`                              | 同時に持てる環境の数。超えると `CreateGame` が `RESOURCE_EXHAUSTED`        |
| `EXTENSIONS_DIR` | `<リポジトリ>/installed-extensions` | ビルド済みの拡張機能（ゲームサーバーと同じ形式）。起動時に読む             |

テンソルアダプタ（`GameDefinition.tensorAdapter`）の無いゲームは `CreateGame` が `UNIMPLEMENTED` を返します。

## テスト

```bash
bun test apps/rl-server     # ルートの bun run test にも含まれる
```
