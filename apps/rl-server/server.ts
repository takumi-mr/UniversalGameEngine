// apps/rl-server/server.ts
// 強化学習の環境サーバー。Redis / MongoDB・認証・Socket.io は使わない（ゲームサーバーとは別のプロセス）
import { EXTENSIONS_DIR, RL_GRPC_PORT } from "@engine/rl-server/config";
import { loadBundlesFromDir } from "@engine/extension-host/bundleDir";
import { startIdleSweeper } from "@engine/rl-server/envStore";
import { startRlGrpcServer } from "@engine/rl-server/grpc-server";

process.on("uncaughtException", (err) => {
  console.error("[UNCAUGHT EXCEPTION]", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[UNHANDLED REJECTION]", reason);
});

// ビルド済みの拡張機能（EXTENSIONS_DIR）も学習に使えるようにしてから受け付ける
await loadBundlesFromDir(EXTENSIONS_DIR);

const stopSweeper = startIdleSweeper();
const { server } = await startRlGrpcServer(RL_GRPC_PORT);

const shutdown = (signal: string) => {
  console.log(`[rl-server] ${signal} received — shutting down`);
  stopSweeper();
  server.forceShutdown();
  process.exit(0);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
