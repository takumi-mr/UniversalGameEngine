# Universal Game Engine: Shared AI package

このパッケージは、ユニバーサルゲームエンジンで使用されるAIプレイヤーおよび探索アルゴリズムの共通インターフェースと、いくつかの標準的な実装を提供します。

## インターフェース

### [IAIPlayer.ts](./IAIPlayer.ts)

すべてのAI・探索ソルバーが実装すべき共通インターフェースです。
主なメソッド:

- `computeNextMove(state, legalActions, options)`: 現在の状態と合法手を受け取り、次に実行するアクションを非同期で返します。

### `IAITensorAdapter`（[`@engine/sdk`](../../sdk/IAITensorAdapter.ts)）

ゲームの状態をニューラルネットワーク等に入力可能なテンソル形式に変換するためのアダプターインターフェースです。ゲーム（拡張機能）側が実装するものなので、インターフェースは SDK にあります。

## 実装済みAIプレイヤー ([AIPlayer/](./AIPlayer/))

### [RandomPlayer.ts](./AIPlayer/RandomPlayer.ts)

合法手の中からランダムに手を選択するシンプルなAIです。ベースラインやテスト用に使用されます。

### [MinimaxPlayer.ts](./AIPlayer/MinimaxPlayer.ts)

ミニマックス法（αβ枝刈り・反復深化）を用いた探索型AIです。確定完全情報ゲームに適しています。
`maxDepth` まで 1 手ずつ深くし、`timeLimitMs` を過ぎたら直前に読み切った深さの最善手を返します。
終局の評価は `winnerIds` から行い（早い勝ち・遅い負けほど高い）、終局していない局面は `evaluationFunction`（既定 0）で評価します。

### [ISMCTSPlayer.ts](./AIPlayer/ISMCTSPlayer.ts)

情報集合 MCTS。反復ごとにマスク済みの状態を決定化で埋め、その状態で合法な手だけで木を辿ります。MCTS と同じく乱数・`winnerIds`・複数人・`timeLimitMs` に対応しています。

### [MCTSPlayer.ts](./AIPlayer/MCTSPlayer.ts)

モンテカルロ木探索 (MCTS) を用いた探索型AIです。盤面評価関数を定義しにくいゲームや、探索空間が広いゲームに適しています。
`iterations` と `timeLimitMs` の早い方で打ち切ります。各ノードは「そのノードへの手を指したプレイヤー」から見た勝率を持つので、3 人以上でも使えます。

### 探索系 AI の共通の前提（[searchUtils.ts](./searchUtils.ts)）

Minimax / MCTS はルールセットの `getLegalActions` / `reduce` / `checkWinCondition` だけで動き、特定のゲームを前提にしません。

- **乱数**: 探索中の `reduce` にも探索用の乱数を渡します（ルールセットは `requireRng` で乱数を必須にしているため）。乱数で決まる展開（山札・ダイス）は 1 回分のサンプルとして扱います。
- **勝敗**: `GameResult.winnerIds` で判定します（`message` の文言には依存しません）。空なら引き分け、複数なら全員の勝ち。
- **手番**: `activePlayers` のうち合法手を持つプレイヤーを 1 人ずつ進めます。同時手番のゲームは「順に出す」近似になります。Minimax は自分以外を全員相手とみなします。
- **例外**: ある手でルールセットが例外を投げたら、その手は探索から外します。
- **隠された情報**: バックエンドは AI から見えない情報（閲覧権限の無い `Secret`）がある局面では、その AI 視点でマスクした状態を渡します（`SocketGameServer.getAiView`。見えない情報が無ければ完全な状態）。
  探索 AI の実体は [createSearchPlayer.ts](./createSearchPlayer.ts) が選びます:
  - 見えない情報なし → MCTS / Minimax
  - 見えない情報あり + ゲームが決定化（`GameDefinition.determinizer`）を持つ → `mcts` は ISMCTS、`minimax` は PIMC（[DeterminizedPlayer.ts](./AIPlayer/DeterminizedPlayer.ts): 決定化ごとに Minimax を回して多数決）
  - 見えない情報あり + 決定化なし → 覗かずに読む手段が無いので、合法手からランダム（ワーカーがゲームタイプごとに 1 回警告）
    今決定化を持つのは大富豪と HighLow（1 ゲーム・先取戦）。他の隠し情報のあるゲームで探索 AI を強くするには、拡張機能に決定化を書く。
- バックエンドの 1 手あたりの思考時間は `AI_THINK_TIME_MS`（既定 2000ms）です。

### [GrpcBotPlayer.ts](./AIPlayer/GrpcBotPlayer.ts)

決定権を外部のgRPCサーバーに委譲するAIプレイヤーです。Python (PyTorch/TensorFlow) 等で実装されたモデルと連携する際に使用します。

### [LLMPlayer.ts](./AIPlayer/LLMPLayer.ts)

LLM（Large Language Model）を使用してゲームの指し手を決定するAIプレイヤーです。プロンプトエンジニアリングを用いてゲーム状態を言語化し、LLMの推論能力を活用します。

## ユーティリティ

### [AITensorAdapterRegistry.ts](./AITensorAdapterRegistry.ts)

各ゲームに応じた `IAITensorAdapter` を管理するためのレジストリです。

### テンソルアダプタの実装（各拡張機能の `ai/`）

`IAITensorAdapter` の実装は各拡張機能（`extensions/<name>/ai/`）にあり、`GameDefinition.tensorAdapter` に付けると `@engine/extension-host` が `aiTensorRegistry` に登録します。gRPC の `Reset`/`Step`（強化学習ループ）と `WaitForTurn`/`SubmitTurn`（実対局の外部ボット）は登録されたゲームでのみ使えます。学習側のコードは [`apps/ml`](../../../apps/ml/README.md) を参照。

| アダプタ                                                                          | ゲーム               | 観測                                                                                                                            | 行動 ID                                                                        |
| --------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [ReversiTensorAdapter.ts](../../../extensions/reversi/ai/ReversiTensorAdapter.ts) | `reversi`            | `size*size`（自分=+1 / 相手=-1 / 空=0）                                                                                         | `y * size + x`                                                                 |
| [ShogiTensorAdapter.ts](../../../extensions/shogi/ai/ShogiTensorAdapter.ts)       | `shogi` / `shogi_3d` | 95 = 自分視点の盤 81（後手は 180 度回転。自分=+駒種 / 相手=-駒種）+ 持ち駒 7×2                                                  | `移動先マス × 27 + 種別`（0-9 移動方向 / 10-19 成り / 20-26 打つ）= 2187 通り  |
| [ChessTensorAdapter.ts](../../../extensions/chess/ai/ChessTensorAdapter.ts)       | `chess` / `chess_3d` | 71 = 自分視点の盤 64（黒は上下反転。自分=+駒種 / 相手=-駒種）+ キャスリング権 4 + アンパッサン 1 + 50 手カウンタ 1 + 同形回数 1 | `移動先マス × 28 + 種別`（0-7 移動方向 / 8-15 ナイト / 16-27 昇格）= 1792 通り |
| [GoTensorAdapter.ts](../../../extensions/go/ai/GoTensorAdapter.ts)                | `go`                 | 2N + 2（N = 盤のサイズ²。9 路なら 164）= 自分視点の盤 N（自分=+1 / 相手=-1）+ 直前の盤 N + 連続パス数 1 + 自分視点のコミ 1      | 打つ点の `index`（0〜N-1）、`N` がパス = N + 1 通り（9 路なら 82）             |

## テスト

各AIの実装には対応する `.test.ts` ファイルが含まれており、基本的な動作や探索の品質を確認できます。
