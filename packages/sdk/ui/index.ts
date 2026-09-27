// packages/sdk/ui/index.ts
// ゲーム画面（Vue）向けの SDK。`vue` を peerDependency として要求する。
// ルールだけを扱うコード（バックエンド・ルールセット）は `@engine/sdk` を使い、ここは import しない。
export * from "@engine/sdk/ui/GameUI";
export * from "@engine/sdk/ui/sound";
export * from "@engine/sdk/ui/useGameSession";
export * from "@engine/sdk/ui/useSelectAndMove";
