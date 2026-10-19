// packages/sdk/vue/index.ts
//
// Vue で盤面を書く道具（React 版は @engine/sdk/react）。vue を optional な peerDependency として要求する。
// 中身（着席・手番・合法手・選んで動かす）は UI フレームワークに依存しない @engine/sdk/ui/session で、ここは Vue の
// リアクティブな値に包むだけ。拡張機能のエントリ（index.ts）はバックエンドも読むので、ここを import しない
// （盤面は @engine/sdk/ui/GameUI の vueBoard(() => import("./Board.vue")) で遅延ロードする）。
export * from "@engine/sdk/vue/vueBoard";
export * from "@engine/sdk/vue/gameHost";
export * from "@engine/sdk/vue/useGameSession";
export * from "@engine/sdk/vue/useSelectAndMove";
// 盤面のコンポーネントがよく一緒に使うもの（React 版と同じく、ここからも import できる）
export { revealed } from "@engine/sdk/ui/revealed";
export type { BoardI18n, GameBoardProps } from "@engine/sdk/ui/board";
