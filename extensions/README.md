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
├── ui/            盤面（Vue なら vueBoard で包む。React なら Board.tsx で defineReactBoard。GameBoard の mount で直接書いてもよい）・Three.js・効果音と、そのテスト（*.vitest.ts、jsdom）
│   └── assets/    画面が使うファイル（3D モデル・テクスチャ・音源）。ホストの public には置かない（下の「アセット」）
├── ai/            テンソルアダプタ・決定化（任意。相手の手札・山札など見えない情報があるゲームは、決定化を書かないと探索 AI がランダムに指す）
├── help.ts        ヘルプの図解・チュートリアル（任意。ui.help。例: extensions/tictactoe/help.ts）
└── locales/       ja.json / en.json（{ "<type>": { name, description, rules, tabs, glossary, tutorials, roomRules, rejections, ... } }）
```

- **依存してよいもの**: `@engine/sdk`（`@engine/sdk/ui`・`@engine/sdk/vue`・`@engine/sdk/react`）と、ホストが提供する共有依存（vue / vue-i18n / vuetify / three / react / react-dom）、自分のパッケージ。
  エンジン実装（`@engine/shared`）・サーバー（`@engine/backend`）・ホストの画面（`@/…`）は import しない（eslint で強制。テストは除く）。
  ローカルでエンジンが要るとき（クライアント側予測）は、ホストが `useGameHost().createLocalEngine(ruleset)`（`@engine/sdk/vue`。React は `@engine/sdk/react`）で渡す
  （`@engine/sdk/prediction` の `PredictiveEngine` に入れる。例: `extensions/cyber-strike/ui/CyberStrike.vue`）。
- **ルールのバージョン**: `version`（semver）。部屋とリプレイに記録され、その版を動かせる定義（ちょうど同じ版か、メジャーが同じ版）で復元・再生される。拡張機能を更新しても古い版は残るので、作成済みの部屋・リプレイは作ったときのルールで続く（動かせる版が無い記録は復元・再生されない）。
  状態・アクションの形や遷移を変えたら MAJOR、互換のある追加は MINOR、挙動を変えない修正は PATCH。画面・文言だけの変更ではルールの version は上げず、package.json の version を上げる。
- **Bun の isolated install**: import する外部パッケージは package.json に宣言する（宣言しないと解決できない）。
- **ビルド済みのバンドルとして配る**: `bun run ext:build extensions/<name>` でホストが実行時に読み込めるバンドルになる
  （[packages/extension-builder/README.md](../packages/extension-builder/README.md)）。バックエンドも読み込むので、**エントリ（index.ts）のトップレベルで Vue・three・React を import しない**
  （盤面は `vueBoard(() => import(...))` か `() => import("./ui/Board")` の中へ）。React の盤面（JSX）は `.tsx` / `.jsx` のファイルだけに書く（ビルダーはサーバー向けのビルドでそれらを空にする。
  書き方は [packages/sdk/README.npm.md](../packages/sdk/README.npm.md) の「React の盤面」、雛形は `packages/sdk/templates/react/`）。SDK は公開エントリ（`@engine/sdk`・`@engine/sdk/ui`・`@engine/sdk/ui/GameUI` など）だけから import する。
- **画像（任意）**: `ui.icon`（アイコン。ゲーム選択画面・部屋一覧などで `emoji` の代わりに出る）と `ui.background`（ゲーム選択画面のカードの背景）。
  `() => import("./assets/icon.png")` の遅延ロードで書く（バンドルでは data URI のチャンクになり、画面を出すときに読む。バックエンドは読まない）か、URL の文字列。
  指定しなければ・読み込めなければ `emoji` を出す。アイコンは正方形、背景は横長（16:9 程度）がよい。
- **アセット（3D モデル・テクスチャ・音源）**: ゲームが使うファイルは**拡張機能に同梱し、ホストの `public/` には置かない**
  （拡張機能をバンドルにして別のホストに入れても、そのまま動くように）。置き場所は `ui/assets/`（`models/`・`textures/`・`sounds/`）で、
  **`?url&no-inline` を付けて import** して URL を受け取る。ビルダー（Vite の lib モード）は何も付けないと全部を base64 で JS に埋め込むので、
  これでファイルのまま `assets/` に出力させる（URL はチャンクからの相対で、どこから配っても解決する）。
  ```ts
  import STONE_MODEL from "@engine/ext-go/ui/assets/models/stone.glb?url&no-inline";
  // 数が多い・名前で引くときは glob（パスは Vite が解釈するので相対で書く）
  const models = import.meta.glob<string>("./assets/models/*.glb", {
    eager: true,
    query: "?url&no-inline",
    import: "default",
  });
  ```
  例: `extensions/chess/ui/assets.ts`（名前でモデルを読む）・`extensions/go/ui/three/GoUI.ts`（1 つずつ import）・
  `extensions/mahjong/ui/assets.ts`（音源。リポジトリに含めない音源は glob で置いてあるものだけを定義に入れる）。
  画面から import するだけなので、バックエンド（サーバー向けのビルド）には入らない。
- **新しく作るとき**は [packages/sdk/templates/](../packages/sdk/templates/game-extension/README.md) の雛形（石取り `game-extension/`・隠し情報のカードゲーム `card-game/`・盤上の駒 `board-game/`・同時に伏せる `simultaneous/`・1 人用パズル `puzzle/`・Vue を使わない盤面 `canvas/`・React の盤面 `react/`）をコピーする。
  インストールは `packages/extension-host/installed.ts` に足し、ルートと extension-host の package.json に `workspace:*` で依存を足して `bun install`。
- **ルールの設定**（部屋を作るときに選べる盤のサイズ・ハウスルールなど）: 下の「ルールの設定の書き方」。
- **ヘルプ**: 下の「ヘルプの書き方」。
- **ホスト側の適合性テスト**（`packages/shared/__tests__/conformance/`）がインストール済みの全ゲームに対して、actionSchema・決定論・不変性・合法手・ハッシュ・乱数（`Math.random` を使わない）・決定化（`determinizer.test.ts`）・席（`seats`。席の数の決め方は下の「席の数の決め方」）・利得（`scores`。下の「結果と利得」）・契約（version / 文言 / 作成時オプション）・ヘルプ（`help.test.ts`）・見える範囲（`visibility.test.ts`）を検証する。

## エンジンが保証すること・しないこと

エンジンと `uge-ext`（ビルダー）が機械的に確かめるのは、**ゲームがエンジンの契約を守っているか**までです。
「面白いか」「実物どおりか」は確かめません。ここは作る人（人でも AI でも）の仕事で、腕の見せどころです。`uge-ext check` が通っても、ゲームができたことにはなりません。

|            | 保証する（`check` / `audit` / テスト）                                                                                        | 保証しない（作る人の仕事）                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| ルール     | 決定論・状態を書き換えない・乱数は `requireRng` だけ・合法手が `actionSchema` を通る・終局で決着が返る・席が足りる（`seats`） | ルールが**そのゲームとして正しいか**（実物の規則との一致・例外の扱い）、遊んで面白いか          |
| 見える範囲 | 他のプレイヤー・観戦者に何が届くか（`Secret`）を一覧にする                                                                    | 隠すべき情報を隠せているか（一覧を見て判断する）、決定化が妥当か                                |
| 画面・操作 | 盤面が文言・ヘルプの参照先を解決できる、チュートリアルを最後まで遊べる                                                        | 見た目・操作感・分かりやすさ・アクセシビリティ。**画面を実際に開いて確かめる**（`uge-ext dev`） |
| バランス   | `uge-ext analyze` が先手・後手の勝率、手数、手の重み、MCTS とランダムの差を**数字で出す**                                     | その数字を見て、ルールをどう直すか（先手有利を許すか、ハンデを入れるか）を決める                |
| 権利       | 何も確かめない                                                                                                                | 商標・著作権・許諾。実物の名前・絵・文言を使ってよいか。公開・配布の可否                        |

- `analyze` の数字は判断の材料です。たとえば「MCTS 同士で先手が 65%」は、バグではなくゲームの性質のこともあります。直すかどうかはゲームの狙い次第です。
- 検査は**通ることが目標ではありません**。落ちたら原因を読み、通ったら「検査が見ていないこと」（上の右の列）を自分で確かめてください。AI に書かせる場合も同じです（検査が通るだけで完成とせず、画面と解析の数字を人が確かめる）。

## ルールの設定の書き方

部屋を作るときに選べるルール（盤のサイズ・ハウスルール・持ち点など）は `GameDefinition.createOptions` に書く。
キーごとの検証関数で、サーバーはここに無いキー・検証を通らない値を捨ててから `getInitialState(options)` に渡す。
`@engine/sdk` の部品で書いた項目は、部屋作成画面（クイック作成・カスタムマッチ）に入力欄が出る。

```ts
import { booleanOptionWith, integerOption, oneOfOption } from "@engine/sdk";

createOptions: {
  // 書いた順に並ぶ。default はルールセットが options を省いたときの値と同じにする（適合性テストが確かめる）
  size: integerOption(4, 16, { default: 8, step: 2 }), // 候補が 12 個以下の整数は選択式、多ければ数値の入力欄
  mode: oneOfOption(["TONPU", "HANCHAN"], { default: "HANCHAN" }), // 選択式
  akaDora: booleanOptionWith({ default: true }), // スイッチ（既定が false なら booleanOption）
  stageId: oneOfOption(stageIds, { hidden: true }), // 画面に出さない（盤面の中で選ぶもの）
},
// キーをまたぐ制約（例: 地雷の数 < マスの数）。画面はこれで落ちる組み合わせのとき作成ボタンを押せなくする
refineCreateOptions: (options) => options,
```

- 文言は `locales/<ja|en>.json` の `<type>.options.<key>` に `label`（必須）・`hint`（任意）・`choices`（選択肢の値 → 表示名。書くなら全部）。
  無ければキー・値をそのまま出す。`{}` や `|` はそのまま表示される（vue-i18n の構文として解釈しない）。
- 自作の検証関数は画面に出ない（検証だけ）。出したいときは `withOptionField(validate, { kind: ..., ... })` で入力欄の形を付ける。
- 画面で選んだ値は `ui.prepareCreateOptions(options)` にも渡るので、選んだ難易度で問題を作る、のようにできる。
- 適合性テスト（`gameConformance.ts` の `createOptionDefaults`。`uge-ext check` も同じ）が、既定値が自分の検証を通ること・
  既定値を渡した初期状態と省いた初期状態が同じことを確かめる。`extensions.test.ts` は ja / en の `label` がそろっていることを確かめる。

## 結果と利得（勝敗だけで足りないゲーム）

`checkWinCondition` は、勝者（`winnerIds`）に加えて、**プレイヤーごとの利得（`scores`）** を返せます。ポーカーの獲得チップ、麻雀の点数、囲碁・リバーシの差、オークションの利益のように、「どれだけ勝ったか」が大事なゲーム向けです。

```ts
getInitialState: ...,
// 利得の取りうる範囲（scores を返すなら必須）。ゼロ和なら対称（引き分けの利得 0 が 0.5 になる）
scoreRange: { min: -400, max: 400 },
checkWinCondition: (state) => ({
  isFinished: state.hand === "DONE",
  winnerIds: [state.winner],
  scores: { [state.p1]: state.profitOfP1, [state.p2]: -state.profitOfP1 },  // ゲームの単位のまま
}),
```

- 勝者と利得は別に決めてよい（レーティングは勝者、探索・学習・解析は利得を使う）。利得は**全員分**を返す。
- 探索 AI・学習の報酬・解析・総当たりは、利得を `scoreRange` で **0〜1 に直した値**（`normalizedUtility`）を使います。同じ「勝ち」でも、大きく勝つ手のほうが評価が高くなります。学習の報酬は 2u − 1（-1〜1。引き分けの水準が 0）。
- `uge-ext analyze` は席ごとの平均の利得（`payoff`。ゲームの単位）も出し、`uge-ext tournament` は AI の組み合わせごとの平均の利得も出します。
- 書かないゲームは、今までどおり勝ち 1・引き分け 0.5・負け 0（`winnerIds` から）です。
- 適合性テストの `scores` が、全員分の有限の利得があるか・`scoreRange` が有効か・利得が範囲に収まるかを確かめます。範囲は広めに取ると、大きな差が 0〜1 の中で潰れにくくなりますが、広すぎると小さな差が見えにくくなります（実際に起こりうる最大の利得を目安に）。

## 席の数の決め方

席（`state.players` の枠）の数は `getInitialState(options)` が決めます。**人数を変えられるゲーム**（`minPlayers` < `maxPlayers`）は、次のどちらかで席を作ってください。

- `options.playersConfig` の長さ = 席の数（ホストのカスタムマッチと同じ書き方。1 席につき 1 要素）。指定が無いときの既定の席数は、そのゲームの普通の人数にする（クイック作成は `playersConfig` を渡さない）。
- ゲーム自身の整数の作成時オプション（例 `seats: integerOption(5, 15, { default: 8 })`）。人数を部屋作成画面で選ばせたいときはこちら。

解析（`uge-ext analyze`）・学習（`apps/rl-server` の `Reset`）・`createTestMatch`・適合性テストは、ホストのカスタムマッチと同じく **`playersConfig` を人数ぶん渡して**ルールセットを作ります（`@engine/shared/seats` の `withSeatCount`）。`playerIds` のような先回りの手掛かりは、本番のホストが捨てるので、席の数の決め方には使わないでください。

- 適合性テストの `seats` が、`minPlayers`〜`maxPlayers` のどの人数でも全員が座れる席ができるかを確かめます（`playersConfig` を読まないゲームは、席の数を決める整数の作成時オプションがあれば通ります）。
- 席が足りないときの解析・テストのエラーには、ルールセットが作った席の数と直し方（`options.playersConfig.length` から席を作る、または `--option seats=N` のようにゲーム自身のオプションを渡す）が出ます。

## ヘルプの書き方

対局画面・部屋一覧の「？」で開くヘルプは、文言（`locales/*.json`）とコード（`ui.help`、契約は `@engine/sdk/ui/help`）から作られる。
どれも任意だが、書けばそのまま出る。例は `extensions/tictactoe/`（図解・チュートリアル・ヒント・用語集・拒否の理由がそろっている）と `extensions/reversi/`。

| 何を                      | 文言（`games.<type>.` の下）                                               | コード                                                    |
| ------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------- |
| 章（タブ）                | `tabs.<key>.{label,title,content}`（content は Markdown）                  | `ui.help.icons.<key>`（アイコン。無ければキー名から推測） |
| 図解（盤面つき）          | 本文に `::board <id>` と書く                                               | `ui.help.diagrams.<id> = { setup, viewer?, hint? }`       |
| 操作できるチュートリアル  | `tutorials.<id>.{title, intro?, done?, steps.<stepId>}`                    | `ui.help.tutorials.<id> = { setup, steps: [...] }`        |
| 用語集                    | `glossary.<id>.{term, reading?, body}`。本文から `[[id]]` / `[[id\|表示]]` | —                                                         |
| この部屋のルール          | `roomRules.<key>`（`{name}` に params を埋め込む）                         | `ui.help.roomRules(state) => [{ key, params? }]`          |
| 手を拒否した理由          | `rejections.<code>`                                                        | ルールセットの `explainInvalidAction(state, action)`      |
| 対局中のヒント（AI の手） | —                                                                          | `ui.help.hints: true` + 盤面が `props.hint` を描く        |

- **本文は Markdown のサブセット**（`@engine/sdk/ui/helpMarkdown`）: 見出し・段落・箇条書き・番号・表・`>` の補足・`**太字**`・`` `コード` ``・http(s) のリンク・画像。HTML は解釈しない（文字として出る）。vue-i18n の構文（`|` の複数形・`@:`）も通さないので、`t()` ではなくホストのヘルプが生の文字列を読む。
- **局面**（図解・チュートリアル）は `setup(ctx)` で作る。`ctx.start(options?)` が全員を着席させて開始した状態（固定シード）を返すので、それを書き換える。閲覧者（あなた）は最初の席の `"you"`（`HELP_VIEWER_ID`）、ほかの席は `"cpu1"`, `"cpu2"`, …（`helpSeatId(i)`）。盤面には閲覧者の視点でマスクした状態が渡る。
- **チュートリアル**のステップは `{ id, expect?(action, state), reply?(state) => actions, hint? }`。`expect` の無いステップは説明だけ（「次へ」で進む）。盤面から届いた手はルールセットで検証してから `expect` と照らし、合っていれば適用して `reply`（相手の応手）まで進める。
- **ヒント**は人間の相手がいない対局（AI・ボット・1 人用）でだけ出る。サーバーの MCTS が、そのプレイヤーから見える情報だけで考える（`apps/backend/help/hints.ts`）。盤面は `useGameSession` の `hint` / `isHint(pred)` で「光らせるマス」を決める。
- **拒否の理由**は手を送った本人にだけ返るが、state はマスク前なので、理由・params に本人から見えない情報（相手の手札など）を入れない。手番・着席・形の不正はホストの共通の文言になるので、ルールセットは「その手そのものの問題」（埋まったマス・二歩など）だけ説明すればよい。
- `help.test.ts`（と `uge-ext check`）が、en と各ロケールで章・用語・部屋のルールがそろっているか、`::board` / `[[id]]` の参照先があるか、図解のヒントが合法か、チュートリアルを最後まで通して遊べるかを確かめる。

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

新しいゲームで手番・フェーズの切り替えが主な仕事になるなら、SDK の `defineFlowRuleset`（ターン・フェーズを設定として書くヘルパー。boardgame.io の turn / phases 相当）を使うと、`activePlayers` の管理・手番の順番・同時手番・フェーズの遷移を書かずに済みます。書き方は [packages/sdk/README.md](../packages/sdk/README.md) の「ターン・フェーズのヘルパー」。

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
  （ビルド済みのバンドルとして入れたゲームは、サーバーではサンドボックスの中で動くので、そもそも Node の組み込み（`fs`・`assert` など）・
  `fetch`・タイマーを使えない。[packages/extension-sandbox/README.md](../packages/extension-sandbox/README.md)）
- （JavaScript特有）`Set` や `Map` のイテレーション順序に強く依存したロジックの実装

### 🎲 乱数の正しい扱い方 (RNG Injection)

カードのシャッフルやダイスロールなど、ゲームにランダム性が必要な場合は、引数として渡される `rng: IGameRNG` インターフェースを必ず使用してください。

```ts
reduce: (state, action, rng) => {
  if (action.type === "ROLL_DICE") {
    // ❌ 悪い例（リプレイ時に再現できなくなる）
    // const dice = Math.floor(Math.random() * 6) + 1;

    // ⭕ 良い例（注入された決定論的RNGを使う）
    // エンジンは常に Seed に基づく ProvablyFairRNG を渡すので、requireRng で受け取る（無いときに別の値で続けない）
    const dice = requireRng(rng).nextInt(1, 6);

    return { ...state, diceResult: dice };
  }
  return state;
};
```

確率・一様な選択・シャッフル・重み付きの抽選は、自分でループを書かず SDK の部品（`packages/sdk/rngHelpers.ts`）を使ってください。
引数の検査（空の配列・負の重み・範囲外の確率は `RangeError`）と、乱数の消費の仕方（どのメソッドを何回呼ぶか）を SDK が保証します。

```ts
import {
  chance,
  createWeightedTable,
  pickOne,
  requireRng,
  sample,
  shuffled,
  takeRandom,
  weightedDrawMany,
} from "@engine/sdk";

// 同じ表で何度も引くなら作り置きする（2048 の 2（90%）/ 4（10%））
const SPAWN = createWeightedTable([4, 2], [1, 9]);

const r = requireRng(rng);
const deck = shuffled(r, buildDeck()); // フィッシャー–イェーツ
const first = pickOne(r, playerIds); // 一様に 1 人
const offered = sample(r, pool, 3); // 重複なしで 3 つ（足りなければ全部）
const stolen = takeRandom(r, hand); // 手札から 1 枚抜き取る（hand は変わる）
const crit = chance(r, 0.25); // 25% で true
const value = SPAWN.pick(r);
const pulls = weightedDrawMany(r, ["N", "R", "SR"], [80, 17, 3], 10); // 10 連（各回独立）
```

乱数の消費の仕方は契約で、変えると記録済みの対局のリプレイが別の展開になります。
自分で書いたループ（`nextInt(0, i)` のフィッシャー–イェーツ・`arr[nextInt(0, n - 1)]`・`arr.splice(nextInt(0, n - 1), 1)`・`nextFloat() < p`）は同じ消費の仕方なので、部品に置き換えても結果は変わりません。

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
