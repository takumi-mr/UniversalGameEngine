// packages/sdk/ui/index.ts
// ゲーム画面向けの SDK のうち、UI フレームワークに依存しないもの: 画面の定義（GameUI・盤面の契約 GameBoard）・
// サーバーから届いた Secret を読む revealed・効果音の定義。Vue で盤面を書く道具は @engine/sdk/vue、React は @engine/sdk/react。
// ルールだけを扱うコード（バックエンド・ルールセット）は `@engine/sdk` を使い、ここは import しない。
// Three.js の共通基盤は `three` を要求するのでバレルに含めず、`@engine/sdk/ui/three/BaseThreeUI` から import する。
export * from "@engine/sdk/ui/GameUI";
export * from "@engine/sdk/ui/revealed";
export * from "@engine/sdk/ui/sound";
