// apps/backend/observability/httpObservability.ts
//
// HTTP の要求ごとに: 要求 ID（X-Request-Id。来ていればそれを使い、無ければ作る。応答にも付ける）、
// メトリクス（件数・所要時間）、アクセスログ（LOG_ACCESS）。/health と /metrics はログに出さない（監視で頻繁に叩かれるため）。
// ルートのラベルは Express が照合したパターン（/rooms/:id など）にして、ID ごとに系列が増えないようにする。
import { randomUUID } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { LOG_ACCESS } from "@engine/backend/config";
import { logEvent } from "@engine/backend/observability/logger";
import {
  errorsTotal,
  httpRequestDuration,
  httpRequests,
} from "@engine/backend/observability/metrics";

const QUIET_PATHS = new Set(["/health", "/metrics"]);
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** 要求 ID（middleware が res.locals に置く） */
export const requestIdOf = (res: Response): string | undefined =>
  typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;

/** メトリクスのルートのラベル。照合したパターンが無ければ（404・静的ファイル）まとめる */
export function routeLabel(req: Request): string {
  const pattern: unknown = req.route?.path;
  if (typeof pattern === "string")
    return `${req.baseUrl}${pattern === "/" && req.baseUrl ? "" : pattern}`;
  return "unmatched";
}

export const httpObservability = (): RequestHandler => (req, res, next) => {
  const incoming = req.get("x-request-id");
  const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  const started = process.hrtime.bigint();

  res.on("finish", () => {
    const seconds = Number(process.hrtime.bigint() - started) / 1e9;
    const route = routeLabel(req);
    const status = res.statusCode;
    httpRequests.inc({ method: req.method, route, status: String(status) });
    httpRequestDuration.observe({ method: req.method, route }, seconds);
    if (status >= 500) errorsTotal.inc({ kind: "http_5xx" });
    if (!LOG_ACCESS || QUIET_PATHS.has(req.path)) return;
    const userId: unknown = res.locals.userId;
    logEvent(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "[http]", {
      requestId,
      method: req.method,
      path: req.originalUrl.split("?")[0],
      route,
      status,
      durationMs: Math.round(seconds * 1000),
      userId: typeof userId === "string" ? userId : undefined,
      ip: req.ip,
    });
  });
  next();
};
