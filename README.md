# 🎲 Universal Game Engine

あらゆるボードゲーム、カードゲーム、パズルを統一されたインターフェースで動作させるための汎用ゲームエンジンプロジェクトです。

ゲームのロジック（ルール）とエンジンの実行環境を分離することで、新しいゲームを迅速かつ一貫した方法で実装・提供できるように設計されています。

## 🧩 ゲームを作る（外部の作者向けクイックスタート）

このリポジトリを clone しなくても、公開している SDK（`@takumi-mr/uge-sdk`）とビルダー（`@takumi-mr/uge-extension-builder`）だけでゲームを作れます。どちらも GitHub Packages にあるので、**最初に**次の 2 行をホームの `~/.npmrc` に書きます（読むだけでも `read:packages` 権限のトークンが要ります）。

```
@takumi-mr:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```bash
export GITHUB_TOKEN=$(gh auth token)      # gh を使っている場合
npx @takumi-mr/uge-extension-builder init my-game --type my_game --title "My Game" --minimal
cd my-game && npm install
npm run dev        # ホスト無しにブラウザで遊びながら作る（保存すると同じ局面のまま差し替わる）
npm test           # ルールのテスト（ホストと同じ経路で指すテストの道具つき）
npm run check      # ホストがインストール時に行う適合性テスト
npm run build      # 管理画面からアップロードする .ugex を作る
```

`npm error 404 ... '@takumi-mr/...' could not be found` は、`.npmrc` が読まれず公開の npm を見に行っていることを表します（`npm config get @takumi-mr:registry` で確かめられます）。

作者向けのドキュメントは次の 2 つです（このリポジトリの `packages/*/README.md` はワークスペースの中で開発する人向けです）。

- [SDK（ルール・画面の書き方、ターン・フェーズのヘルパー、隠し情報、レシピ）](https://github.com/takumi-mr/UniversalGameEngine/blob/main/packages/sdk/README.npm.md)
- [ビルダー（init / dev / check / build、テストの道具）](https://github.com/takumi-mr/UniversalGameEngine/blob/main/packages/extension-builder/README.npm.md)

見本は [`examples/connect-four`](./examples/connect-four/README.md)（四目並べ）と [`examples/bid-and-pick`](./examples/bid-and-pick/README.md)（ターン・フェーズのヘルパーで書いた同時手番のカードゲーム）です。

## ✨ 主な特徴

- **Reducerパターンによる状態管理**: 副作用のない予測可能な状態遷移。Undo/Redoやリプレイの実装が容易です。
- **隠匿情報の動的制御 (`Secret<T>`)**: 不完全情報ゲームにおける情報の非対称性を宣言的に定義可能。
- **マルチプロトコル通信**: WebSockets (Socket.io) に加え、高パフォーマンスな **gRPC** および REST API をサポート。
- **ネットワーク最適化**: **State Delta (JSON Patch)** による差分更新伝送により、通信帯域を最小限に抑制。
- **シームレスなAI統合**: 統一された `IAIPlayer` インターフェースにより、ランダム、**Minimax (Alpha-Beta)**、**MCTS (モンテカルロ木探索)**、**ISMCTS**（隠し情報）などのAIをプラグイン可能。どのゲームにも設定なしで対戦相手とヒントが付く。
- **AIテンソル変換 (`AITensorAdapter`)**: ゲーム状態を機械学習に最適なテンソル形式へ自動変換する仕組みを標準装備。学習済みモデル（AlphaZero 風 / DQN）や外部のボットを対局相手にできる。
- **ゲームを後から足せる**: ゲームは拡張機能で、署名したバンドル（`.ugex`）を管理画面からアップロードするか、ストア（リポジトリ）から選んでインストールする。サーバー側のコードは QuickJS のサンドボックス、画面は sandbox の iframe で動く。
- **遊び方の幅**: リアルタイム対局・観戦・チャット・非同期対局（1 手 N 日）・プライベートの部屋（PIN）・分岐リプレイと AI 解析・レーティング。デスクトップ版はオフラインモードと LAN 公開（mDNS で自動発見）に対応。

---

## 🚀 セットアップと実行

### 前提条件

- [Bun](https://bun.sh/) (v1.3.10 以上を推奨)
- [Go Task](https://taskfile.dev/) (推奨コマンドランナー)

### インストール

ルートディレクトリで以下を実行して依存関係をインストールします：

```bash
bun install
```

### 起動方法

フロントエンドとバックエンドを同時に起動するには、ルートディレクトリで以下のコマンドを実行します：

```bash
bun run dev  # または task dev
```

> **個別起動の場合:**
>
> - Backend: `cd apps/backend && bun dev`
> - Frontend: `cd apps/frontend && bun dev`
>
> Redis / MongoDB なしで試すときは `task dev:memory`（インメモリ・1 プロセス）。コマンドの一覧は [AGENTS.md](./AGENTS.md) の「セットアップとよく使うコマンド」。

---

## 🏗️ モノレポ構成

本プロジェクトは機能ごとに分割されたモノレポ構成を採用しています。

- **[`apps/frontend`](./apps/frontend/README.md)**: Vue 3 + Vite + TypeScript。Three.jsを利用した3D表示をサポート。ブラウザ版に加え、**Electron** によるデスクトップアプリも提供。
- **[`apps/backend`](./apps/backend/README.md)**: Bunベース。Socket.io、gRPC (Node gRPC JS) の両方を搭載。
- **[`packages/sdk`](./packages/sdk/README.md)**: ゲーム（拡張機能）とエンジンの契約（`GameRuleset` / `GameDefinition` / `IGameEngine` など）を公開する SDK。
- **[`extensions/*`](./extensions/README.md)**: ゲーム（拡張機能）。1 ゲーム = 1 パッケージで、ルール・画面・文言・AI 変換を持つ。ルールにはバージョン（semver）があり、部屋とリプレイに記録される。
- **[`examples/connect-four`](./examples/connect-four/README.md)**: 公開版の SDK（`@takumi-mr/uge-sdk`）とビルダー（`uge-ext`）だけで作った四目並べの拡張機能のサンプル。ワークスペースの外の作者と同じ作り方で、`.ugex` を管理画面からアップロードして動かす。
- **[`examples/bid-and-pick`](./examples/bid-and-pick/README.md)**: 同じく公開版だけで作ったカードゲーム「せり取り」。ルールを SDK のターン・フェーズのヘルパー（`defineFlowRuleset`）で書いた例で、同時手番の伏せ入札 → 勝った人だけの選択、の 2 フェーズを設定として書く。
- **[`packages/extension-host`](./packages/extension-host/installed.ts)**: インストール済みの拡張機能の一覧と、ホストのレジストリへの登録。ビルド済みのバンドルの読み込み・署名の確認。
- **[`packages/extension-builder`](./packages/extension-builder/README.md)**: 拡張機能のビルダー `uge-ext`（init / dev / check / build / pack / sign / audit / analyze / repo-index）。
- **[`packages/extension-sandbox`](./packages/extension-sandbox/README.md)**: ビルド済みの拡張機能のサーバー向けのコードを動かす QuickJS（WASM）のサンドボックス。
- **[`packages/shared`](./packages/shared/README.md)**: コアエンジン（ゲームは持たない）と AI プレイヤー、適合性テスト、ゲームの解析。
- **[`k8s`](./k8s/README.md)**: Kubernetes へのデプロイの設定。
- **[`apps/rl-server`](./apps/rl-server/README.md)**: 強化学習の環境サーバー（gRPC `TrainingService`: `Reset`/`Step`/`Simulate`）。本番のゲームサーバーとは別プロセスで、学習するマシンの中だけで動かす。
- **[`apps/ml`](./apps/ml/README.md)**: Python (PyTorch)。学習サーバーの `Reset`/`Step`/`Simulate` を使った強化学習クライアントと Google Colab ノートブック。

---

## 🎮 対応ゲーム一覧 (GameRuleset)

すべて [`extensions/`](./extensions/README.md) の拡張機能として実装されています。

| カテゴリ           | ゲーム名                           | ステータス  | 備考                                                  |
| ------------------ | ---------------------------------- | ----------- | ----------------------------------------------------- |
| **ボードゲーム**   | リバーシ                           | ✅ 実装済み | フェルトの盤と 2 色の石の 3D。返る石が回る            |
|                    | 3D 立体リバーシ                    | ✅ 実装済み | 立方体の中で 26 方向に挟む                            |
|                    | 将棋                               | ✅ 実装済み | 足付き盤と柘植の駒の 3D。持ち駒は駒台、成ると裏返る   |
|                    | チェス                             | ✅ 実装済み | 寄木の盤とガラスの駒の 3D                             |
|                    | 囲碁                               | ✅ 実装済み | 19 路。榧の足付き碁盤とレンズ形の碁石の 3D            |
|                    | 三目並べ                           | ✅ 実装済み |                                                       |
|                    | マンカラ                           | ✅ 実装済み |                                                       |
|                    | バックギャモン                     | ✅ 実装済み | ダブリングキューブ（作成オプション `doublingCube`）   |
|                    | Equilibrium                        | ✅ 実装済み | 独自の幾何学的戦略ゲーム                              |
| **カードゲーム**   | 大富豪                             | ✅ 実装済み |                                                       |
|                    | テキサスホールデム                 | ✅ 実装済み | ベッティング・隠匿情報処理に対応                      |
|                    | テキサスホールデム（トーナメント） | ✅ 実装済み | チップ持ち越し・脱落・ブラインド上昇                  |
|                    | スピード                           | ✅ 実装済み | リアルタイムアクション系                              |
|                    | 花札 (こいこい)                    | ✅ 実装済み |                                                       |
|                    | ハイアンドロー                     | ✅ 実装済み |                                                       |
|                    | ハイアンドロー（先取戦）           | ✅ 実装済み | N ゲーム先取                                          |
|                    | ババ抜き / ジジ抜き                | ✅ 実装済み | 2〜4 人。ジジ抜きは作成オプション `jiji`              |
|                    | 掘るか、逃げるか                   | ✅ 実装済み | 2〜8 人。全員同時に秘密で決めるプッシュ・ユア・ラック |
| **パズル・その他** | 数独                               | ✅ 実装済み |                                                       |
|                    | 2048                               | ✅ 実装済み | スライドパズル。盤面 3〜8 マス                        |
|                    | ノノグラム                         | ✅ 実装済み | お絵かきパズル。5×5〜20×20 の 4 段階 + おまかせ生成   |
|                    | ふたご鏡                           | ✅ 実装済み | オリジナル。鏡写しに動く 2 つのコマを同時にゴールへ   |
|                    | 一筆書き                           | ✅ 実装済み | すべてのマスを一筆で通る。5×5〜9×9 + おまかせ生成     |
|                    | 詰将棋                             | ✅ 実装済み | 1・3・5・7 手詰。玉方は最長に逃げる（自動）           |
|                    | マインスイーパー                   | ✅ 実装済み |                                                       |
|                    | 箱入り娘                           | ✅ 実装済み | スライディングパズル                                  |
|                    | ハノイの塔                         | ✅ 実装済み |                                                       |
|                    | Logic Lab                          | ✅ 実装済み | 論理回路パズル                                        |
|                    | 麻雀                               | ✅ 実装済み |                                                       |
|                    | リーチ麻雀（対局）                 | ✅ 実装済み | 東風戦・半荘戦                                        |
| **その他**         | 人狼                               | ✅ 実装済み | 正体隠匿系パーティーゲーム                            |
|                    | 十種競技                           | ✅ 実装済み | いろんなゲームを種目として渡り歩く総合戦              |
|                    | サイバー・ストライク               | ✅ 実装済み | 入力予測とロールバックのあるリアルタイム対戦          |
|                    | 論理回路サンドボックス             | ✅ 実装済み | 自由に論理回路を組む実験場                            |
|                    | 回路のゆりかご - EVE Protocol -    | ✅ 実装済み | ノベルゲーム                                          |

---

## 🏗️ アーキテクチャ概要 (Architecture Overview)

本プロジェクトは、堅牢性、再現性、および拡張性を最優先した多層アーキテクチャを採用しています。

### 1. 全体構造

```mermaid
graph TD
    subgraph "Presentation Layer (apps/frontend)"
        Vue["Vue 3 / Vite"]
        Three["Three.js (3D Renderer)"]
        UI["UI Components (2D)"]
    end

    subgraph "Communication Layer"
        Socket["Socket.io (Realtime)"]
        GRPC["gRPC (Bots / External)"]
        Delta["JSON Patch (Delta Syncing)"]
    end

    subgraph "Core Engine (packages/shared)"
        Engine["UniversalEngine (Core)"]
        Ruleset["GameRuleset (extensions/*)"]
        RNG["ProvablyFairRNG (Determinism)"]
        Secret["Secret<T> (Obfuscation)"]
    end

    subgraph "Persistence & AI"
        DB["MongoDB / Redis"]
        AI["AI Players (MCTS, LLM, etc.)"]
        Replay["ReplayEngine"]
    end

    Vue --> Socket
    Bots["External Bots / apps/ml"] --> GRPC
    Socket --> Engine
    GRPC --> Engine
    Engine --> Ruleset
    Engine --> RNG
    Engine --> Secret
    Engine --> DB
    AI --> Engine
    Replay --> Engine
```

### 2. データフロー (Data Flow)

プレイヤーのアクションがどのように処理され、状態が更新されるかのシーケンスです。

```mermaid
sequenceDiagram
    participant Client
    participant WS
    participant Match
    participant Engine
    participant Ruleset
    participant DB

    Client->>WS: send action
    WS->>Match: forward action
    Match->>Engine: dispatch(action)
    Engine->>Ruleset: validate
    Ruleset-->>Engine: ok
    Engine->>Ruleset: reduce
    Engine->>DB: save state
    Engine-->>Match: new state
    Match-->>WS: broadcast
    WS-->>Client: state update
```

### 3. コア・エンジン設計思想

#### Reducerパターンとイミュータビリティ

エンジンの状態遷移は、Reduxにインスパイアされた **Reducerパターン** に基づいています。

- **純粋関数**: `reduce(state, action) -> newState` は副作用を持たず、現在の状態とアクションのみから次の状態を決定します。
- **完全なイミュータビリティ**: 開発環境では `deepFreeze` を用いて状態の破壊的変更を禁止し、予期せぬバグを未然に防ぎます。

#### 検証可能な決定論 (Provably Fair Determinism)

`IGameRNG` インターフェースを通じて、**決定論的な乱数生成** を行います。

- **再現性**: 初期シードとアクションログがあれば、誰でも同じゲーム展開を1ビットの狂いなく再現可能です。
- **Provably Fair**: `serverSeed`（秘密）と `clientSeed`（公開）を組み合わせたハッシュ化により、運営側による不正操作が不可能な公平性を担保します。

### 4. 情報制御の自動化 (`Secret<T>`)

不完全情報ゲーム（麻雀、ポーカー等）における情報の非対称性を、型レベルで安全に扱います。

- **宣言的な秘匿**: 状態定義内で `Secret<T>` 型を使用することで、「誰にどの情報を見せるか」を定義。
- **自動マスク処理**: `getMaskedState(playerId)` を呼び出すだけで、エンジンが再帰的に状態を走査し、権限のない情報を自動的に伏せ字（`"?"`等）に変換してクライアントへ送信します。

### 5. プレゼンテーション層の分離 (Renderer-Agnostic)

フロントエンドは特定のレンダリングライブラリに依存しません。

- **Three.js**: `Shogi.vue`, `Chess.vue`, `Reversi.vue`, `Reversi3D.vue` 等、空間認識やリッチな表現が必要なゲームで使用。
- **DOM/CSS**: `TicTacToe.vue`, `Daifugo.vue` 等、軽量でアクセシビリティが重要なゲームで使用。
- **拡張性**: 盤面の契約はフレームワーク非依存の `GameBoard`（`mount` / `update` / `unmount`）で、Vue のほか React（`@engine/sdk/react`）や Canvas・Babylon.js・Unity (WebGL) でもコアロジックを崩さずに書けます。

### 6. AI エコシステム

共通の `IAIPlayer` インターフェースにより、多種多様な意思決定アルゴリズムをシームレスに統合。

- **探索ベース**: Minimax (Alpha-Beta pruning), MCTS (UCT Algorithm), ISMCTS / PIMC（隠し情報。決定化を使う）。
- **学習ベース**: `apps/ml` の AlphaZero 風 / DQN。学習済みモデルや登録済みボットを gRPC で対局相手・リプレイ解析の評価器にできる。
- **LLMベース**: `LLMPlayer` による自然言語対話型・推論型AI。
- **非同期実行**: 重い計算を伴うAIは Web Workers や外部サーバーで実行され、エンジン本体のリアルタイム性を損ないません。

### 7. 通信・スケーラビリティ

- **State Delta (JSON Patch)**: 状態全体ではなく、変更箇所のみを送信することで通信帯域を劇的に削減。
- **プロトコル・アグノスティック**: `INetworkClient` 抽象化により、WebSocket (低遅延重視) と gRPC (型安全・高スループット重視) を透過的に切り替え可能。画面（ブラウザ・Electron）は Socket.io と REST を使い、gRPC は外部のボット・学習済みモデルなどブラウザ以外のクライアントが使う。
- **ステートレス設計**: 対局の状態（AI ボット構成を含む）は Redis / MongoDB に永続化され、着手は Redis ロックの中で「読込 → 適用 → 保存」されます。Socket.io は Redis アダプタで束ねられ、空室クリーンアップも Redis 上の予約で動くため、バックエンドはそのまま複数台に並べられます（[apps/backend/README.md](./apps/backend/README.md)）。

---

## 🧠 状態遷移の数学的モデル (Formal Model)

本エンジンは、ゲームの進行を数学的な「状態遷移関数」として厳密に定義しています。

### 1. 状態遷移の形式化

ゲームのルール遂行は、状態空間 $S$ とアクション空間 $A$ を用いて、決定論的な状態遷移関数 $T$ として定義されます。

$$T: S \times A \rightarrow S \cup \{\text{Invalid}\}$$

乱数シード $\sigma$ を含めることで、非線形な遷移も純粋関数として維持されます。

### 2. 分析と応用

- **履歴の完全再現**: 任意の $t$ における状態 $S_t$ は、初期状態 $S_0$ とアクション系列 $A_{1..t}$ の合成により一意に定まります。
- **到達空間分析**: 状態をノード、アクションをエッジとする有向グラフとしてゲームを捉え、AIの最短経路探索や動的計画法に適用します。
- **平均分岐数 (Branching Factor)**: $E_S [|A_{\text{legal}}(S)|]$ を算出することで、ゲームの複雑性とAIに必要な計算リソースを定量化します。
