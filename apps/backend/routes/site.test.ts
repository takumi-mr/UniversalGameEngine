import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import express from "express";
import request from "supertest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUNTIME_CONFIG_SCRIPT, siteRouter } from "@engine/backend/routes/site";

let dir: string;
let app: express.Express;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "uge-site-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>app</title>");
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets", "index-abc.js"), "console.log(1)");
  writeFileSync(join(dir, "runtime-config.js"), "// default");
  app = express();
  app.use(siteRouter(dir));
  // 画面のルートと同じパスの API
  app.get("/rooms/:type", (_req, res) => {
    res.status(401).json({ error: "unauthorized" });
  });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

describe("siteRouter（LAN に公開したときに画面を配る）", () => {
  test("dist にあるファイルはそのまま返す", async () => {
    const res = await request(app).get("/assets/index-abc.js");
    expect(res.status).toBe(200);
    expect(res.text).toBe("console.log(1)");
  });

  test("ページの移動には、画面のルートでも index.html を返す", async () => {
    for (const path of ["/", "/rooms/tictactoe", "/game/tictactoe/abc"]) {
      const res = await request(app).get(path).set("Accept", HTML);
      expect(res.status).toBe(200);
      expect(res.text).toContain("<title>app</title>");
    }
  });

  test("fetch（Accept: */* / JSON）は API に回す", async () => {
    const res = await request(app).get("/rooms/tictactoe").set("Accept", "*/*");
    expect(res.status).toBe(401);
    const json = await request(app).get("/rooms/tictactoe").set("Accept", "application/json");
    expect(json.status).toBe(401);
  });

  test("runtime-config.js は dist の既定のものより、接続先をこのページのオリジンにする設定を返す", async () => {
    const res = await request(app).get("/runtime-config.js");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("javascript");
    expect(res.text).toBe(RUNTIME_CONFIG_SCRIPT);
  });

  test("dist の外のファイルは返さない", async () => {
    const res = await request(app).get("/..%2f..%2fetc%2fpasswd").set("Accept", "*/*");
    expect(res.status).toBe(404);
  });
});
