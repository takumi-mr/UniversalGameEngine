# ゲーム拡張機能の雛形

ルール（`GameRuleset`）と画面（Vue の盤面コンポーネント・効果音）を 1 つにまとめた、エンジンの拡張機能としてのゲームの雛形です。
このディレクトリをコピーして、名前とルールを書き換えれば新しいゲームになります。題材は石取り（Nim）です。

```
game-extension/
├── index.ts       エントリ。defineGameExtension({ ...ゲーム情報, ruleset, ui: { category, component, sound } })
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
Vue の実行時コード（`useGameSession` など）を引き込まないためです。`component` / `sound` は遅延ロード（`() => import(...)`）なので、
バックエンドが実行することはありません。

## ホストとの約束

- **盤面**: ホストは `state`（閲覧者視点でマスク済み）/ `myPlayerId`（観戦者・リプレイは `"SPECTATOR"`）/ `gameId` / `clockSkew` を渡し、
  `action` イベントで受け取ったアクションをサーバーへ送ります。
  「自分は誰か・何ができるか」は `useGameSession(props, emit, Ruleset)` の `isPlayer` / `isMyTurn` / `legalActions` / `can` / `send` を使い、ルール判定を UI に書かないでください。
  `send` は `playerId` を付け、観戦者なら何もしません。
- **リプレイ**: 同じコンポーネントが観戦者視点で使われます。崩れるなら `ui.replay: false`。
- **効果音**: 開始・自分の手番・勝敗はホストが共通で鳴らします。`sound.ts` にはゲーム固有の音だけを書きます。
- **ルール**: [packages/shared/rules/README.md](../../../shared/rules/README.md) のベストプラクティス（純粋関数、`requireRng`、`Secret<T>`、`actionSchema`）に従います。

## 現状

`tensorAdapter` は定義に付けられますが、gRPC の強化学習・外部ボットが使うのはまだ `packages/shared/ai/TensorAdapter/index.ts` で `aiTensorRegistry` に登録したアダプタだけです（ルール管理の仕組みを入れるときに、定義の `tensorAdapter` を登録するようにする）。

拡張機能の形でのゲームの登録（バックエンドがルールを管理し、フロントから登録する）はまだありません。
この雛形は型検査・lint・テストの対象で、`apps/frontend/src/games/extensionTemplate.test.ts` がホストとして盤面をマウントできることを確認しています。
