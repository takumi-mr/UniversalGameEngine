// apps/rl-server/server.ts
// 強化学習の環境サーバー。Redis / MongoDB・認証・Socket.io は使わない（ゲームサーバーとは別のプロセス）
import {
  EXTENSIONS_DIR,
  RL_GRPC_PORT,
  RL_TRUST_EXTENSIONS,
  RL_SIM_MIN_CHUNK,
  RL_SIM_WORKERS,
  RL_STATE_IDLE_MS,
} from "@engine/rl-server/config";
import { loadBundlesFromDir } from "@engine/extension-host/bundleDir";
import { startIdleSweeper } from "@engine/rl-server/envStore";
import { startRlGrpcServer } from "@engine/rl-server/grpc-server";
import { SimulationPool } from "@engine/rl-server/simPool";

process.on("uncaughtException", (err) => {
  console.error("[UNCAUGHT EXCEPTION]", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[UNHANDLED REJECTION]", reason);
});

// ビルド済みの拡張機能（EXTENSIONS_DIR）も学習に使えるようにしてから受け付ける
// （既定はサンドボックス。RL_TRUST_EXTENSIONS ならネイティブ）
if (RL_TRUST_EXTENSIONS) {
  console.warn(
    "⚠️  RL_TRUST_EXTENSIONS: extensions in EXTENSIONS_DIR run natively without the sandbox",
  );
}
await loadBundlesFromDir(EXTENSIONS_DIR, undefined, { trusted: RL_TRUST_EXTENSIONS });

// BatchSimulate を並列に計算する Worker（それぞれが同じゲームを読み込む）
const pool = await SimulationPool.start({
  workers: RL_SIM_WORKERS,
  minChunk: RL_SIM_MIN_CHUNK,
  extensionsDir: EXTENSIONS_DIR,
  trustExtensions: RL_TRUST_EXTENSIONS,
  stateIdleMs: RL_STATE_IDLE_MS,
});
console.log(`🧮 ${pool.readyWorkers} simulation worker(s) ready (min chunk ${RL_SIM_MIN_CHUNK})`);

const stopSweeper = startIdleSweeper();
const { server } = await startRlGrpcServer(RL_GRPC_PORT, { pool });

const shutdown = (signal: string) => {
  console.log(`[rl-server] ${signal} received — shutting down`);
  stopSweeper();
  server.forceShutdown();
  pool.close();
  process.exit(0);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
