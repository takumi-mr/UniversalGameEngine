// packages/sdk/ui/index.ts
// ゲーム画面向けの SDK。盤面の契約（GameBoard）はフレームワーク非依存で、Vue で書くための道具（defineVueBoard・
// useGameSession など）も含むので `vue` を peerDependency として要求する。
// ルールだけを扱うコード（バックエンド・ルールセット）は `@engine/sdk` を使い、ここは import しない。
// Three.js の共通基盤は `three` を要求するのでバレルに含めず、`@engine/sdk/ui/three/BaseThreeUI` から import する。
export * from "@engine/sdk/ui/GameUI";
export * from "@engine/sdk/ui/vueBoard";
export * from "@engine/sdk/ui/gameHost";
export * from "@engine/sdk/ui/revealed";
export * from "@engine/sdk/ui/sound";
export * from "@engine/sdk/ui/useGameSession";
export * from "@engine/sdk/ui/useSelectAndMove";
