// apps/backend/server.ts
// 最初に読み込む: LOG_FORMAT=json なら、ここから先のログ（ほかのモジュールの読み込み中のものも）を 1 行 1 件の JSON にする
import "@engine/backend/observability/installLogging";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";
import Redis from "ioredis";
import { createAdapter } from "@socket.io/redis-adapter";

import {
  GRPC_ENABLED,
  isClusterMode,
  METRICS_PORT,
  REDIS_URL,
  STATIC_DIR,
  TRUST_PROXY,
} from "@engine/backend/config";
import authRoutes from "@engine/backend/routes/auth";
import roomsRoutes from "@engine/backend/routes/rooms";
import gameRoutes from "@engine/backend/routes/game";
import replaysRoutes from "@engine/backend/routes/replays";
import botsRoutes from "@engine/backend/routes/bots";
import ratingsRoutes from "@engine/backend/routes/ratings";
import extensionsRoutes from "@engine/backend/routes/extensions";
import adminsRoutes from "@engine/backend/routes/admins";
import auditRoutes from "@engine/backend/routes/audit";
import { siteRouter } from "@engine/backend/routes/site";
import { loadInstalledBundles } from "@engine/backend/extensions/installedBundles";
import { setupSocketIO } from "@engine/backend/socket";
import { startCleanupSweeper } from "@engine/backend/socket/roomManager";
import { startDeadlineSweeper } from "@engine/backend/store/deadlineSweeper";
import { startBotForfeitSweeper } from "@engine/backend/bots/presence";
import { INSTANCE_ID } from "@engine/backend/network/io";
import { errorsTotal, startMetricsServer } from "@engine/backend/observability/metrics";
import { httpObservability } from "@engine/backend/observability/httpObservability";

process.on("uncaughtException", (err) => {
  errorsTotal.inc({ kind: "uncaught_exception" });
  console.error("[UNCAUGHT EXCEPTION]", err);
});
process.on("unhandledRejection", (reason, _promise) => {
  errorsTotal.inc({ kind: "unhandled_rejection" });
  console.error("[UNHANDLED REJECTION]", reason);
});

// ビルド済みの拡張機能（EXTENSIONS_DIR）を登録してから受け付ける（保存済みの部屋の復元にもルールが要るため）
await loadInstalledBundles();

const app = express();
// プロキシの後ろでは X-Forwarded-For から接続元 IP を取る（認証のレート制限に使う）
if (TRUST_PROXY !== undefined) {
  const numeric = Number(TRUST_PROXY);
  app.set("trust proxy", Number.isInteger(numeric) ? numeric : TRUST_PROXY);
}
// 要求 ID・メトリクス・アクセスログ（すべての要求に。画面の配信も含む）
app.use(httpObservability());
app.use(cors());
app.use(express.json());
// 画面も配る（LAN に公開したオフラインモード）。画面のルートと API のパスが重なるので API より先に置き、
// ページの移動だけを画面に回す（routes/site.ts）
if (STATIC_DIR) app.use(siteRouter(STATIC_DIR));

// --- HTTP Endpoints ---
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});
app.use("/auth", authRoutes);
app.use("/rooms", roomsRoutes);
app.use("/game", gameRoutes);
app.use("/replays", replaysRoutes);
app.use("/bots", botsRoutes);
app.use("/ratings", ratingsRoutes);
app.use("/extensions", extensionsRoutes);
app.use("/admins", adminsRoutes);
app.use("/audit", auditRoutes);

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*" }, // 開発用
});

// 複数インスタンス構成: Socket.io のルーム / ブロードキャスト / serverSideEmit を Redis の pub/sub で共有する。
// これにより、どのインスタンスに接続しているクライアントにも io.to(room).emit が届き、
// fetchSockets() はクラスタ全体のソケットを返す。
const adapterClients: Redis[] = [];
if (isClusterMode()) {
  const pubClient = new Redis(REDIS_URL);
  const subClient = pubClient.duplicate();
  adapterClients.push(pubClient, subClient);
  for (const client of adapterClients) {
    client.on("error", (err) => console.error("[Socket.IO Redis adapter]", err));
  }
  io.adapter(createAdapter(pubClient, subClient));
  console.log(`🔗 Socket.IO Redis adapter enabled (instance ${INSTANCE_ID})`);
}

// Setup Socket.IO
setupSocketIO(io);

// 空室クリーンアップ（予約はストアにあるので、どのインスタンスが拾ってもよい）
const stopCleanupSweeper = startCleanupSweeper();
// 手番の締切（予約はストアにあるので、どのインスタンスが拾ってもよい）
const stopDeadlineSweeper = startDeadlineSweeper();
// 切断した登録済みボットの猶予つき離席（予約はストアにあるので、どのインスタンスが拾ってもよい）
const stopBotForfeitSweeper = startBotForfeitSweeper();

const PORT = Number(process.env.PORT ?? 3000);
// 待ち受けるアドレス（未設定なら全インターフェイス）。オフラインモードは 127.0.0.1 だけにする
const HOST = process.env.HOST || undefined;
// 待ち受けられない（ポートが使われているなど）なら終わる（uncaughtException で握りつぶして動き続けないように。
// デスクトップ版はこれを見て別のポートで起動し直す）
httpServer.on("error", (err) => {
  console.error("[HTTP] cannot listen:", err);
  process.exit(1);
});
httpServer.listen(PORT, HOST, () => {
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : PORT;
  // デスクトップ版はこの行から実際のポートを読む（PORT=0 で空いているポートを選ばせるため）
  console.log(`🚀 Realtime Engine Platform running on port ${port}`);
});

// メトリクス（Prometheus）は API とは別のポートで出す（METRICS_PORT を設定したときだけ）
const metricsServer =
  METRICS_PORT !== undefined && Number.isInteger(METRICS_PORT)
    ? startMetricsServer(METRICS_PORT, process.env.METRICS_HOST || undefined)
    : null;

const GRPC_PORT = process.env.GRPC_PORT || 50051;
// 遅延 import: grpc-server は読み込んだ時点で proto をファイルから読むので、使わないとき（オフラインモードの
// 1 ファイルの実行ファイル。proto を同梱していない）は読み込まない
const grpcServer = GRPC_ENABLED
  ? import("@engine/backend/grpc-server")
      // GRPC_HOST: 待ち受けるアドレス（既定 0.0.0.0）。GRPC_TLS_CERT / GRPC_TLS_KEY: TLS の証明書と鍵（PEM のファイル）
      .then(({ startGrpcServer, grpcTlsFromEnv }) =>
        startGrpcServer(GRPC_PORT, {
          host: process.env.GRPC_HOST || undefined,
          tls: grpcTlsFromEnv(),
        }),
      )
      .catch((err) => {
        console.error("[gRPC] startup failed:", err);
        return null;
      })
  : Promise.resolve(null);

// --- Graceful shutdown ---
// スケールイン時に接続を切ってから終了する。状態はすべてストアにあるので、
// 切断されたクライアントは別のインスタンスへ再接続すれば続きから遊べる。
let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Shutdown] ${signal} received — closing connections`);
  stopCleanupSweeper();
  stopDeadlineSweeper();
  stopBotForfeitSweeper();
  try {
    (await grpcServer)?.server.forceShutdown();
    metricsServer?.close();
    await io.close();
    for (const client of adapterClients) await client.quit().catch(() => {});
  } catch (err) {
    console.error("[Shutdown] Error while closing:", err);
  }
  process.exit(0);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
// オフラインモード（デスクトップ版が子プロセスとして起動する）: 親とつないだ標準入力が閉じたら終わる。
// 親が強制終了しても（will-quit が呼ばれなくても）サーバーだけが残らないように
if (process.env.EXIT_ON_STDIN_CLOSE === "true") {
  process.stdin.on("end", () => shutdown("stdin closed"));
  process.stdin.on("close", () => shutdown("stdin closed"));
  process.stdin.resume();
}
