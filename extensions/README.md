# ゲーム拡張機能（extensions）

ゲームはエンジンの**拡張機能**です。エンジン（`@engine/shared`）はゲームを 1 つも持たず、ここにある拡張機能を
`packages/extension-host/installed.ts` の一覧からホストのレジストリに登録して動かします。

## 構成

1 ゲーム（3D 版などの派生を含む）= 1 パッケージ（`@engine/ext-<name>`）です。

```
extensions/<name>/
├── package.json   @engine/ext-<name>。peerDependencies に @engine/sdk とホストの共有依存（vue / vue-i18n / vuetify / three）
├── index.ts       defineGameExtension({...}) の配列を default export（ルール + 画面 + 文言 + 作成時オプション + テンソルアダプタ）
├── rules/         ルールセット（GameRuleset）とそのテスト（*.test.ts、bun:test）
├── ui/            盤面（Vue なら vueBoard で包む。GameBoard の mount で直接書いてもよい）・Three.js・効果音と、そのテスト（*.vitest.ts、jsdom）
テンソルアダプタ・決定化（任意。相手の手札・山札など見えない情報があるゲームは、決定化を書かないと探索 AI がランダムに指す）
└── locales/       ja.json / en.json（{ "<type>": { name, description, rules, tabs, ... } }）
```

- **依存してよいもの**: `@engine/sdk`（`@engine/sdk/ui`）と、ホストが提供する共有依存（vue / vue-i18n / vuetify / three）、自分のパッケージ。
  エンジン実装（`@engine/shared`）・サーバー（`@engine/backend`）・ホストの画面（`@/…`）は import しない（eslint で強制。テストは除く）。
  ローカルでエンジンが要るとき（クライアント側予測）は、ホストが `useGameHost().createLocalEngine(ruleset)`（`@engine/sdk/ui`）で渡す
  （`@engine/sdk/prediction` の `PredictiveEngine` に入れる。例: `extensions/cyber-strike/ui/CyberStrike.vue`）。
- **ルールのバージョン**: `version`（semver）。部屋とリプレイに記録され、その版を動かせる定義（ちょうど同じ版か、メジャーが同じ版）で復元・再生される。拡張機能を更新しても古い版は残るので、作成済みの部屋・リプレイは作ったときのルールで続く（動かせる版が無い記録は復元・再生されない）。
  状態・アクションの形や遷移を変えたら MAJOR、互換のある追加は MINOR、挙動を変えない修正は PATCH。画面・文言だけの変更ではルールの version は上げず、package.json の version を上げる。
- **Bun の isolated install**: import する外部パッケージは package.json に宣言する（宣言しないと解決できない）。
- **ビルド済みのバンドルとして配る**: `bun run ext:build extensions/<name>` でホストが実行時に読み込めるバンドルになる
  （[packages/extension-builder/README.md](../packages/extension-builder/README.md)）。バックエンドも読み込むので、**エントリ（index.ts）のトップレベルで Vue・three を import しない**
  （盤面は `vueBoard(() => import(...))` の中へ）。SDK は公開エントリ（`@engine/sdk`・`@engine/sdk/ui`・`@engine/sdk/ui/GameUI` など）だけから import する。
- **画像（任意）**: `ui.icon`（アイコン。ゲーム選択画面・部屋一覧などで `emoji` の代わりに出る）と `ui.background`（ゲーム選択画面のカードの背景）。
  `() => import("./assets/icon.png")` の遅延ロードで書く（バンドルでは data URI のチャンクになり、画面を出すときに読む。バックエンドは読まない）か、URL の文字列。
  指定しなければ・読み込めなければ `emoji` を出す。アイコンは正方形、背景は横長（16:9 程度）がよい。
- **新しく作るとき**は [packages/sdk/templates/game-extension/](../packages/sdk/templates/game-extension/README.md) の雛形をコピーする。
  インストールは `packages/extension-host/installed.ts` に足し、ルートと extension-host の package.json に `workspace:*` で依存を足して `bun install`。
- **ホスト側の適合性テスト**（`packages/shared/__tests__/conformance/`）がインストール済みの全ゲームに対して、actionSchema・決定論・不変性・合法手・ハッシュ・契約（version / 文言 / 作成時オプション）を検証する。

## 登録商標のあるゲーム

名前やルールに第三者の登録商標があるゲームは、このリポジトリ（組み込み）には入れない。別リポジトリ **`takumi-mr/uge-trademarked-games`**（非公開）で、
公開版の SDK（`@takumi-mr/uge-sdk`）とビルダー（`uge-ext`）だけに依存する拡張機能として管理し、`uge-ext build --pack` で作った `.ugex` を
管理画面（`/admin/extensions`）からインストールする（書き方は [examples/connect-four/](../examples/connect-four/README.md) と同じ）。

| ゲーム（type）                         | 移した先                                            |
| -------------------------------------- | --------------------------------------------------- |
| UNO（`uno`）                           | `uge-trademarked-games/extensions/uno`              |
| Pokémon TCG Pocket（`pokemon_pocket`） | `uge-trademarked-games/extensions/pokemon-pocket`   |
| The Game of Life（`the_game_of_life`） | `uge-trademarked-games/extensions/the-game-of-life` |
| Rubik's Cube（`rubiks_cube`）          | `uge-trademarked-games/extensions/rubiks-cube`      |
| Wordle（`wordle`）                     | `uge-trademarked-games/extensions/wordle`           |

`type` とルールのバージョンは組み込みだったときのままなので、インストールすれば作成済みの部屋・リプレイも動く。
オセロ（Othello は登録商標）は一般名の **リバーシ**（`reversi` / `reversi_3d`、`@engine/ext-reversi`）としてこのリポジトリに残している。

---

# ルールの実装ガイド

拡張性が高くメンテナンスしやすいゲームルール（Ruleset）を実装するためのベストプラクティスとガイドラインです。

---

## 🛠 ベストプラクティス

### 1. Action Dispatcher Pattern (脱・巨大 switch)

`reduce` 関数内で巨大な `switch` 文を書くのではなく、アクションタイプごとにハンドラー関数を分離します。

```ts
const ACTION_MAP = {
  MOVE: handleMove,
  ATTACK: handleAttack,
};
```

### 2. Phase-Based Logic

ゲームの進行状態（例：`AUCTION`, `MAIN_GAME`, `ROUND_END`）ごとに Reducer やバリデーションを分割することで、複雑な状態遷移を整理できます。

### 3. Atomic State Mutators

状態の深い階層を更新する処理をユーティリティ化し、バグの混入を防ぎます。

---

## 🔒 秘匿情報の管理 (Confidential Information)

対戦ゲームにおいて「自分だけに見える手札」や「山札の内容」などの秘匿情報を扱う場合、`Secret<T>` 型と `createSecret` ユーティリティを使用します。

### `createSecret` の使い方

エンジンは `Secret` 型を見つけると、`visibleTo` に指定されたプレイヤー以外に対して自動的にデータをマスク（デフォルトでは `"?"` に置換）します。

```ts
import { createSecret } from "@engine/sdk";

// 初期状態の定義例
const state = {
  // プレイヤー1にだけ見える秘密
  handP1: createSecret(["CardA", "CardB"], ["player1"]),

  // 全員に見せたくない山札（空の配列を指定すれば、誰にも見えない）
  deck: createSecret(deckCards, []),

  // マスク時の値を指定する場合（例：枚数だけ見せたい）
  handP2: createSecret(["CardC"], ["player2"], ["?"]),
};
```

**メリット**:

- `maskState` を手動で書く必要がなくなります。
- データの定義箇所に閲覧権限が記述されるため、仕様の把握が容易です。

### 動的な公開範囲の変更 (Peek / Reveal)

ゲーム中に「相手の手札を覗く（Peek）」や「全員にカードを公開する（Reveal）」といった処理を行う場合、`visibleTo` 配列を更新するだけで実現できます。

```ts
reduce: (state, action) => {
  switch (action.type) {
    case "PEEK_HAND":
      // 自分の手札に加え、ターゲットプレイヤーの手札の公開範囲に自分を追加する
      const targetId = action.targetPlayerId;
      return {
        ...state,
        hands: {
          ...state.hands,
          [targetId]: {
            ...state.hands[targetId],
            visibleTo: [...state.hands[targetId].visibleTo, action.playerId],
          },
        },
      };

    case "REVEAL_ALL":
      // 全員に公開するには '*' を追加する
      return {
        ...state,
        hands: {
          ...state.hands,
          player1: { ...state.hands["player1"], visibleTo: ["*"] },
        },
      };
  }
};
```

---

## 📝 モジュール化されたルール実装例

```ts
import { z } from "zod";
import {
  createSecret,
  type BaseGameState,
  type BaseGameAction,
  type GameRuleset,
  type Secret,
} from "@engine/sdk";

// --- Types ---
export interface MyState extends BaseGameState {
  phase: "PRE" | "MAIN";
  // 秘匿情報として定義
  hands: Record<string, Secret<string[]>>;
}

export type MyAction =
  | { type: "DRAW"; playerId: string }
  | { type: "PLAY"; playerId: string; card: string };

// --- Ruleset Implementation ---

export const MyModularRuleset: GameRuleset<MyState, MyAction> = {
  getInitialState: (options) => ({
    status: "WAITING",
    version: 0,
    phase: "PRE",
    hands: {
      player1: createSecret([], ["player1"]),
      player2: createSecret([], ["player2"]),
    },
  }),

  // クライアントから届く形の検証（サーバーが isValidAction の前に通す）。playerId / timestamp はサーバーが付ける
  actionSchema: z.discriminatedUnion("type", [
    z.object({ type: z.literal("DRAW") }),
    z.object({ type: z.literal("PLAY"), card: z.string().max(8) }),
  ]),

  isValidAction: (state, action) => {
    if (state.status !== "PLAYING") return false;
    return true;
  },

  reduce: (state, action) => {
    switch (action.type) {
      case "DRAW":
        // ... ドローロジック ...
        return state;
      default:
        return state;
    }
  },

  checkWinCondition: (state) => ({ isFinished: false }),
  getLegalActions: (state, playerId) => [],
};
```

---

## ⚖️ ルールの完全決定論的制約 (Strict Determinism)

`UniversalGameEngine` では、リプレイ機能、クライアントでの予測フェーズ、AIシミュレーション（MCTSなど）を正しく動作させるために、**ゲームルールは完全決定論的（Strictly Deterministic）であること**が不可欠な条件となります。

同じ初期シード（構成）と、同じアクション履歴を与えられた場合、エンジンは**常に100%同じ状態（ハッシュ）**を再現できなければなりません。

### 🚨 禁止事項 (Prohibited Actions)

`getInitialState` や `reduce` をはじめとするルールセット内の純粋関数において、以下の使用は**厳禁**です。これらを使用すると、実行環境やタイミングによって異なる状態が生成され、リプレイ同期や不正検知のためのハッシュ検証が崩壊します。

- `Math.random()` の使用
- `Date.now()` や `new Date()` など、現在時刻に依存するロジック
- `Math.random()`等に依存したランダムなID生成（UUID等）
- 外部API通信、DBアクセス、ファイルアクセスなどの副作用（Side Effects）
- （JavaScript特有）`Set` や `Map` のイテレーション順序に強く依存したロジックの実装

### 🎲 乱数の正しい扱い方 (RNG Injection)

カードのシャッフルやダイスロールなど、ゲームにランダム性が必要な場合は、引数として渡される `rng: IGameRNG` インターフェースを必ず使用してください。

```ts
reduce: (state, action, rng) => {
  if (action.type === "ROLL_DICE") {
    // ❌ 悪い例（リプレイ時に再現できなくなる）
    // const dice = Math.floor(Math.random() * 6) + 1;

    // ⭕ 良い例（注入された決定論的RNGを使う）
    // エンジンが内部でSeedに基づくProvablyFairRNGを渡します
    const dice = rng ? rng.nextInt(1, 6) : 1;

    return { ...state, diceResult: dice };
  }
  return state;
};
```

※ゲームの進行中、エンジンはクライアントシード・サーバーシードから初期化された `ProvablyFairRNG` インスタンスを `reduce` 関数に注入し、一貫した乱数シーケンスを提供します。

### 🧪 決定論的テスト (Testing Determinism)

実装したルールセットがこの完全決定論の要件を満たしているか確認するために専用の `assertDeterministic` テストユーティリティが用意されています。

このユーティリティは、同じシードを設定した2つの独立したエンジンインスタンスを立ち上げ、並行して合法手（Legal Actions）を自動で処理しながら、毎ステップで以下の項目が「完全に一致するか」を極限までテストします。

1. **State:** 完全等価性
2. **Hash:** 状態ハッシュの一致
3. **Masked State:** 観測者ごとの秘匿情報マスク結果の一致
4. **Legal Actions:** プレイ可能な手のリストの一致
5. **Pure Reduce:** RNGインスタンスを分離した状態での `reduce` 関数の純粋性確保

**テストの組み込み例:**

```ts
import { assertDeterministic } from "@engine/shared/testing/assertDeterministic"; // テストはエンジンを使ってよい

test("My Ruleset is strictly deterministic", () => {
  assertDeterministic({
    rules: myRuleset,
    options: {
      clientSeed: "fixed-seed-A",
      serverSeed: "fixed-seed-B",
    },
    playerIds: ["player-1", "player-2"],
    maxSteps: 50, // 最大50手まで自動計算して検証
  });
});
```

> [!IMPORTANT]
> **マージ条件**
> インストール済みのすべての拡張機能は、`packages/shared/__tests__/conformance/determinism.test.ts` において自動的にこの決定論テストの対象となります。
> **この決定論テストを通過しないゲームルール（非決定論的な挙動を含むコード）は、リポジトリへのマージが許可されません。**
> 独自のルールを実装し、PRを作成する前には、必ずこのテストを完全にクリアできることを確認してください。
