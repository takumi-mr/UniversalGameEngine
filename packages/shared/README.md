# 🧠 Universal Game Engine - Shared (Core)

フロントエンドとバックエンドの双方で共有される、ゲームエンジンのコアロジックと AI エンジンを格納しています。
エンジンはゲームを 1 つも持ちません。ゲームは拡張機能（[`extensions/`](../../extensions/README.md)）で、[`@engine/extension-host`](../extension-host/index.ts) がインストール済みのものをレジストリに登録します。

## 🏗️ ディレクトリ構造

- `/ai`: 統一された `IAIPlayer` インターフェースに基づく AI 探索アルゴリズム（`AIPlayer/`: Random / Minimax / MCTS / ISMCTS / PIMC / gRPC ボット / LLM）と、テンソルアダプタのレジストリ（`AITensorAdapterRegistry.ts`。アダプタ本体は各拡張機能）。詳しくは [ai/README.md](./ai/README.md)。
- `/conformance`: 適合性テストの本体（`gameConformance.ts`・ヘルプの検査 `helpConformance.ts`・見える範囲の一覧 `visibility.ts`）。管理画面からのインストール・`uge-ext check`・下のテストが同じ実装を使う。
- `/__tests__/conformance`: インストール済みの全ゲームに対する適合性テスト（actionSchema・決定論・不変性・合法手・ハッシュ・決定化・ヘルプ・見える範囲・拡張機能の契約）。
- `/analysis`: ゲームの解析（`uge-ext analyze`・開発サーバーの「解析」タブ。`gameAnalysis.ts` / `stats.ts`）。
- `/help`: ヘルプの図解・チュートリアルの局面を作る `helpScenes.ts`（フロントのヘルプと適合性テストで共有）。
- `/replay`: 分岐リプレイの木（`ReplayTree.ts`）。
- `/rl`: 強化学習の環境（`RlEnvironment.ts`。学習サーバー `apps/rl-server` が使う）。
- `/stores`: セッションの記録・リポジトリの型（`repository.ts`）。
- `/testing`: テストの道具（`withTestRng.ts` / `assertDeterministic.ts`）。
- `/utils`: 乱数（`ProvablyFairRNG` / `MersenneTwisterRNG`）・ハッシュ・複製・凍結。
- `/network`: **gRPC** プロト定義（`game.proto`。生成物は `generated/`）および WebSocket 用のメッセージ型定義。
- `UniversalEngine.ts`: 状態遷移、バリデーション、差分計算を統括。
- `ReplayEngine.ts`: リプレイ記録から局面を再現する。
- `GameRegistry.ts`: ゲームレジストリ（空で始まり、`@engine/extension-host` が拡張機能を登録する。type の重複・不正な version を拒否。1 つのゲームに複数の版の定義を持てる）。

## 📐 設計の核心：GameRuleset

新しいゲームは、[`@engine/sdk`](../sdk/README.md) の `GameRuleset` インターフェースを実装した拡張機能（[`extensions/`](../../extensions/README.md)）として作り、[`packages/extension-host/installed.ts`](../extension-host/installed.ts) に足すことで登録されます。

```typescript
interface GameRuleset<TState extends BaseGameState, TAction extends BaseGameAction, TOptions> {
  // 初期状態を生成する（乱数が必要な場合は rng を使う）
  getInitialState: (options?: TOptions, rng?: IGameRNG) => TState;
  // クライアント由来のアクションの形（型・必須項目・範囲）を検証する zod スキーマ。サーバーが isValidAction の前に通す。
  // 状態に依存する（サブゲームへ委譲する）ときは (state) => schema の関数
  actionSchema?: ActionSchema<TAction> | ((state: TState) => ActionSchema<TAction>);
  // そのアクションが現在の状態で合法かどうか
  isValidAction: (state: TState, action: TAction) => boolean;
  // 新しい状態を返す純粋関数（Reducer）。開発環境では state は deepFreeze される
  reduce: (state: TState, action: TAction, rng?: IGameRNG) => TState;
  // 終了判定と勝者（{ isFinished, winnerIds?, message? }）
  checkWinCondition: (state: TState) => GameResult;
  // 特定プレイヤーが今指せる合法手の完全なリスト（AI・強化学習用）
  getLegalActions: (state: TState, playerId: string) => TAction[];

  // 任意
  applyWinResult?: (state: TState, result: GameResult) => TState; // 終局時のスコア精算等
  getTimeoutAction?: (state: TState, playerId: string) => TAction | null; // 制限時間切れ時の自動アクション
  maskAction?: (state: TState, action: TAction, viewerId: string) => TAction | null; // 配信するアクションを閲覧者ごとに伏せる
  explainInvalidAction?: (state: TState, action: TAction) => ActionRejection | undefined; // 拒否の理由
  ownsStart?: boolean; // true ならエンジンが組み込みで START しない（開始時に手番を準備するルールセット）
}
```

プレイヤーの着席と `WAITING → PLAYING` 遷移は、エンジンの組み込みアクション `JOIN` / `START` が行います（ルールセットがこれらを定義していればそちらが優先）。ルールセットは `status === "PLAYING"` のときだけゲーム内アクションを受け付ける前提で実装してください。

乱数はエンジンが常に渡す `rng` だけを使い、`Math.random` は使いません（`requireRng(rng)` で受け取る）。シードは状態に記録されるため、すべての対局がリプレイで再現できます。

この強力な抽象化により、エンジンはゲームの具体的な挙動に依存せず、Undo/Redo、通信最適化、AI 探索などを全ゲームに一律に提供します。

## 🤖 先進的な AI 統合

- **探索アルゴリズム**: **Minimax (Alpha-Beta)**, **MCTS (モンテカルロ木探索)**, **ISMCTS**（隠し情報）が標準搭載されています。どのゲームにも設定なしで対戦相手が付くことが目的で、強さは外部の AI に任せます（[ai/README.md](./ai/README.md) の「位置づけ」）。
- **強化学習の環境 (`rl/RlEnvironment.ts`)**: Gym 風の `Reset` / `Step` と木探索用の `Simulate`（報酬・観測の視点の規則）。通信に依存せず、学習サーバー（`apps/rl-server`）が gRPC の殻をかぶせて使う。
- **AI テンソル連携 (`IAITensorAdapter`)**: 各ゲームの状態を機械学習ライブラリで扱いやすい数値配列へ変換する仕組み。拡張機能の `ai/` に実装して `GameDefinition.tensorAdapter` に付けると、学習サーバー（[`apps/rl-server`](../../apps/rl-server/README.md)）の gRPC `Reset` / `Step` から強化学習ループ（[`apps/ml`](../../apps/ml/README.md)）で利用できます。
