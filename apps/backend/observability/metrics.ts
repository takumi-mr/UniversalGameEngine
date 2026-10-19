// apps/backend/observability/metrics.ts
//
// 運用の見える化: Prometheus 形式のメトリクス。METRICS_PORT を設定すると、そのポートの `GET /metrics` で出す
// （公開する API のポートとは分ける）。各インスタンスが自分の値を出し、Prometheus 側で足し合わせる。
//   uge_http_requests_total / uge_http_request_duration_seconds   HTTP の件数と所要時間（ルート・状態コードごと）
//   uge_socket_connections                                          接続中の Socket.IO クライアント
//   uge_sessions_cached                                             このインスタンスが持つ対局セッション
//   uge_game_actions_total                                          着手（ゲームごと、適用 / 拒否の理由）
//   uge_games_finished_total                                        終局した対局（ゲームごと）
//   uge_rate_limited_total                                          レート制限で断った要求（制限ごと）
//   uge_errors_total                                                捕まえられなかった例外など（種類ごと）
//   uge_audit_events_total                                          監査ログに残した操作（操作・結果ごと）
// ほかに prom-client の既定のプロセスのメトリクス（CPU・メモリ・イベントループの遅れなど。uge_ 付き）。
import { createServer, type Server } from "node:http";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: "uge_" });

export const httpRequests = new Counter({
  name: "uge_http_requests_total",
  help: "HTTP requests by method, route and status code",
  labelNames: ["method", "route", "status"] as const,
  registers: [registry],
});

export const httpRequestDuration = new Histogram({
  name: "uge_http_request_duration_seconds",
  help: "HTTP request duration in seconds by method and route",
  labelNames: ["method", "route"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const socketConnections = new Gauge({
  name: "uge_socket_connections",
  help: "Connected Socket.IO clients on this instance",
  registers: [registry],
});

/** 対局セッションの数は読むときに数える（sessionStore を読み込む側で setSessionCounter を呼ぶ） */
let countSessions: () => number = () => 0;
export const setSessionCounter = (fn: () => number): void => {
  countSessions = fn;
};
new Gauge({
  name: "uge_sessions_cached",
  help: "Game sessions held in memory by this instance",
  registers: [registry],
  collect() {
    this.set(countSessions());
  },
});

export const gameActions = new Counter({
  name: "uge_game_actions_total",
  help: "Game actions by game type and result (applied, or the rejection code)",
  labelNames: ["game_type", "result"] as const,
  registers: [registry],
});

export const gamesFinished = new Counter({
  name: "uge_games_finished_total",
  help: "Finished games by game type",
  labelNames: ["game_type"] as const,
  registers: [registry],
});

export const rateLimited = new Counter({
  name: "uge_rate_limited_total",
  help: "Requests refused by a rate limiter",
  labelNames: ["limiter"] as const,
  registers: [registry],
});

export const errorsTotal = new Counter({
  name: "uge_errors_total",
  help: "Errors by kind (uncaught_exception, unhandled_rejection, http_5xx)",
  labelNames: ["kind"] as const,
  registers: [registry],
});

export const auditEvents = new Counter({
  name: "uge_audit_events_total",
  help: "Audit log events by action and outcome",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

/** METRICS_PORT で `GET /metrics` を出すサーバーを起動する */
export function startMetricsServer(port: number, host?: string): Server {
  const server = createServer((req, res) => {
    if (req.method !== "GET" || (req.url ?? "").split("?")[0] !== "/metrics") {
      res.writeHead(404).end();
      return;
    }
    registry
      .metrics()
      .then((body) => {
        res.writeHead(200, { "Content-Type": registry.contentType }).end(body);
      })
      .catch((err: unknown) => {
        console.error("[metrics] failed to collect:", err);
        res.writeHead(500).end();
      });
  });
  server.on("error", (err) => console.error("[metrics] cannot listen:", err));
  server.listen(port, host, () => console.log(`📈 Metrics on port ${port} (GET /metrics)`));
  return server;
}
