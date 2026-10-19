// 運用の見える化: HTTP のメトリクス（ルートのパターンごと）・要求 ID・JSON のログの書式・/metrics のサーバー
import { afterAll, describe, expect, test } from "bun:test";
import request from "supertest";
import express from "express";
import type { AddressInfo } from "node:net";
import { httpObservability } from "@engine/backend/observability/httpObservability";
import { registry, startMetricsServer } from "@engine/backend/observability/metrics";
import { formatJsonLine } from "@engine/backend/observability/logger";

const app = express();
app.use(httpObservability());
const rooms = express.Router();
rooms.get("/:id", (req, res) => {
  res.json({ id: req.params.id });
});
app.use("/rooms", rooms);
app.get("/boom", (_req, res) => {
  res.status(500).end();
});

const metricsServer = startMetricsServer(0, "127.0.0.1");
afterAll(() => {
  metricsServer.close();
});

describe("httpObservability", () => {
  test("要求 ID を付ける（来たものは引き継ぎ、不正なものは作り直す）", async () => {
    const generated = await request(app).get("/rooms/a");
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    const passed = await request(app).get("/rooms/a").set("X-Request-Id", "req-123");
    expect(passed.headers["x-request-id"]).toBe("req-123");
    const bad = await request(app).get("/rooms/a").set("X-Request-Id", "has space");
    expect(bad.headers["x-request-id"]).not.toBe("has space");
  });

  test("ルートはパターンで数え（ID ごとに系列を作らない）、照合しないものはまとめる。5xx はエラーにも数える", async () => {
    await request(app).get("/rooms/x1");
    await request(app).get("/rooms/x2");
    await request(app).get("/nowhere");
    await request(app).get("/boom");
    const metrics = await registry.metrics();
    expect(metrics).toMatch(
      /uge_http_requests_total\{method="GET",route="\/rooms\/:id",status="200"\} \d+/,
    );
    expect(metrics).not.toContain('route="/rooms/x1"');
    expect(metrics).toMatch(
      /uge_http_requests_total\{method="GET",route="unmatched",status="404"\} 1/,
    );
    expect(metrics).toMatch(/uge_errors_total\{kind="http_5xx"\} [1-9]/);
    expect(metrics).toContain("uge_http_request_duration_seconds_bucket");
  });
});

describe("startMetricsServer", () => {
  test("GET /metrics で Prometheus の書式を返し、ほかは 404", async () => {
    await new Promise<void>((resolve) =>
      metricsServer.listening ? resolve() : metricsServer.once("listening", () => resolve()),
    );
    const { port } = metricsServer.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/metrics`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const body = await res.text();
    expect(body).toContain("uge_process_resident_memory_bytes");
    expect(body).toContain("uge_sessions_cached");
    expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
  });
});

describe("formatJsonLine", () => {
  test("時刻・レベル・メッセージ・インスタンスと項目を 1 行の JSON にする。Error はスタックを残す", () => {
    const line = formatJsonLine("error", "failed", {
      err: new Error("x"),
      gameId: "g1",
      skip: undefined,
    });
    expect(line).not.toContain("\n");
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed).toMatchObject({ level: "error", msg: "failed", gameId: "g1" });
    expect(parsed.time).toBeString();
    expect(parsed.instance).toBeString();
    expect(parsed).not.toHaveProperty("skip");
    expect((parsed.err as { stack: string }).stack).toContain("Error: x");
  });

  test("書けない値（循環参照）でもメッセージは残す", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(JSON.parse(formatJsonLine("info", "hello", { cyclic }))).toMatchObject({ msg: "hello" });
  });
});
