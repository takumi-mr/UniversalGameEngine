# ゲーム拡張機能の雛形

ルール（`GameRuleset`）と画面（盤面・効果音。盤面は Vue で書いて `vueBoard` で包む）を 1 つにまとめた、エンジンの拡張機能としてのゲームの雛形です。
このディレクトリをコピーして、名前とルールを書き換えれば新しいゲームになります。題材は石取り（Nim）です。

ほかの雛形も同じ構成で、題材だけが違います: `../card-game/`（隠し情報のあるカードゲーム）・`../board-game/`（盤上で駒を動かす）・`../simultaneous/`（全員が同時に伏せて選ぶ）・`../puzzle/`（1 人用パズル）・`../canvas/`（Vue を使わない盤面）・`../react/`（React の盤面）。リポジトリの外では `uge-ext init --template <id>` で選びます。

```
game-extension/
├── package.json   @example/ext-nim（name / version がバンドルの id / version になる）
├── index.ts       エントリ。defineGameExtension({ ...ゲーム情報, ruleset, ui: { category, board: vueBoard(() => import("./Board.vue")), sound } })
├── rules.ts       ルール（GameRuleset）と actionSchema（zod）。フロントでもバックエンドでも動く
├── rules.test.ts  ルールの単体テスト（bun:test）
├── tensorAdapter.ts       強化学習・外部ボット用の状態 ⇄ テンソル変換（任意。tensorAdapter に付ける）
├── tensorAdapter.test.ts  行動 ID と合法手の 1 対 1 対応のテスト
├── Board.vue      盤面コンポーネント。GameBoardProps を受け取り、action イベントを出す
└── sound.ts       効果音（任意）
```

## 依存してよいもの

| ファイル                        | import してよいもの                                                             |
| ------------------------------- | ------------------------------------------------------------------------------- |
| `rules.ts` / `tensorAdapter.ts` | `@engine/sdk`、`zod`、純粋な計算ライブラリ                                      |
| `index.ts`                      | `@engine/sdk/ui/GameUI`（Vue を実行しない。バックエンドも読む）、自分のファイル |
| `Board.vue` / `sound.ts`        | `@engine/sdk/ui`、`vue`、自分のファイル                                         |

エンジン実装（`@engine/shared`）やホストのフロント（`@/…`、Vuetify、i18n）は import しません（eslint で強制）。
画面の見た目はコンポーネントの中で完結させ、ホストの UI ライブラリに頼らないでください。

`index.ts` が `@engine/sdk/ui` ではなく `@engine/sdk/ui/GameUI` から import しているのは、バックエンドがこのファイルを読み込んだときに
Vue の実行時コード（`useGameSession` など）を引き込まないためです。`board` / `sound` は遅延ロード（`() => import(...)`）なので、
バックエンドが実行することはありません。

## ホストとの約束

- **盤面**: 契約はフレームワーク非依存の `GameBoard`（`mount(el, ctx)` → `{ update, unmount }`、`@engine/sdk/ui/board`）です。
  ホストは `state`（閲覧者視点でマスク済み）/ `myPlayerId`（観戦者・リプレイは `"SPECTATOR"`）/ `gameId` / `clockSkew` を props として渡し、
  `ctx.send` で受け取ったアクションをサーバーへ送ります。この雛形は Vue で書いて `vueBoard(() => import("./Board.vue"))` で包んでいるので、
  コンポーネントは props を受け取り `action` イベントを出すだけで済みます（Three.js / Babylon.js / Unity などを直接使うなら `defineGameBoard({ mount })`）。
  「自分は誰か・何ができるか」は `useGameSession(props, emit, Ruleset)` の `isPlayer` / `isMyTurn` / `legalActions` / `can` / `send` を使い、ルール判定を UI に書かないでください。
  `send` は `playerId` を付け、観戦者なら何もしません。
- **リプレイ**: 同じ盤面が観戦者視点で使われます（`send` は何もしない）。崩れるなら `ui.replay: false`。
- **効果音**: 開始・自分の手番・勝敗はホストが共通で鳴らします。`sound.ts` にはゲーム固有の音だけを書きます。
- **ヘルプ**: `index.ts` の `messages`（章 `tabs`・用語集 `glossary`・チュートリアルの文言 `tutorials`・拒否の理由 `rejections`。本文は Markdown）と `help`（図解 `diagrams`・チュートリアル `tutorials`・ヒント `hints`）がヘルプになります。
  盤面は `props.hint`（おすすめの手）を `useGameSession` の `isHint` で目立たせます。ルールの `explainInvalidAction` は、指せない手の理由を返します。
  書き方は [extensions/README.md](../../../../extensions/README.md) の「ヘルプの書き方」。`npm run check` がチュートリアルを最後まで遊べるかまで確かめます。
- **ルール**: [extensions/README.md](../../../../extensions/README.md) のベストプラクティス（純粋関数、`requireRng`、`Secret<T>`、`actionSchema`）に従います。

## インストール

**リポジトリの外で作る（作者向け）**: `@takumi-mr/uge-extension-builder` の `uge-ext init` がこの雛形からプロジェクトを作ります
（SDK の import は `@takumi-mr/uge-sdk` に、ゲームの type は指定のものに置き換わります）。

```bash
npx @takumi-mr/uge-extension-builder init my-game --type my_game
cd my-game && npm install && npm run check && npm run build   # .ugex を管理画面からアップロード
```

**バンドルとして入れる（ホストを再ビルドしない）**: このディレクトリは `package.json` を持っているので、そのままビルドできます。

```bash
bun run ext:build packages/sdk/templates/game-extension --out installed-extensions/nim --sign-key <秘密鍵>
# バックエンドを再起動すると「石取り（雛形）」がゲーム一覧に出る
```

ホストは信頼する鍵（`EXTENSION_TRUSTED_KEYS`）で署名したバンドルだけを読みます（鍵は `uge-ext keygen`）。手元で試すだけなら署名せず、バックエンドを `EXTENSION_ALLOW_UNSIGNED=true` で起動しても読めます。

**組み込みとして入れる（ワークスペースに加える）**:

1. このディレクトリを `extensions/<name>/` にコピーし、`package.json` を作る（`"name": "@engine/ext-<name>"`、`main: "index.ts"`。既存の `extensions/tictactoe/package.json` が参考になる）。相対 import は `@engine/ext-<name>/...` に直す。
2. `packages/extension-host/installed.ts` に import を足し、ルートと `packages/extension-host` の package.json に `"@engine/ext-<name>": "workspace:*"` を足して `bun install`。

雛形そのものはインストールされていません（型検査・lint・テストの対象で、`apps/frontend/src/games/extensionTemplate.test.ts` がホストとして盤面をマウントできることを、`packages/extension-builder/build.test.ts` がバンドルにしてもルールが同じ結果になることを確認しています）。
