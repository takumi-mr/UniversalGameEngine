// 拡張機能の管理 API: 管理者だけが .ugex をインストール・有効/無効の切り替えができ、
// インストールしたゲームはその場で登録され、一覧・ファイル配信・部屋作成の可否に反映される。
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import request from "supertest";
import express from "express";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import extensionsRoutes from "@engine/backend/routes/extensions";
import { signUserToken } from "@engine/backend/auth/token";
import { gameRegistry } from "@engine/extension-host";
import { extensionRepo } from "@engine/backend/extensions/extensionStore";
import { ensureGameType, isGameTypeCreatable } from "@engine/backend/extensions/installedBundles";
import {
  ConformanceTimeoutError,
  runConformanceInWorker,
} from "@engine/backend/extensions/runConformance";
import { writeUnpackedBundle } from "@engine/backend/extensions/bundleLoader";
import { unpackExtensionArchive } from "@engine/backend/extensions/archive";
import { bundleFixture } from "@engine/backend/extensions/__fixtures__/bundleFixture";

const app = express();
app.use(express.json());
app.use("/extensions", extensionsRoutes);

const as = (userId: string) => ({ Authorization: `Bearer ${signUserToken(userId)}` });
const upload = (archive: Uint8Array, userId = "admin") =>
  request(app)
    .post("/extensions/admin")
    .set(as(userId))
    .set("Content-Type", "application/octet-stream")
    .send(Buffer.from(archive));

let prevAdmins: string | undefined;
beforeAll(() => {
  prevAdmins = process.env.ADMIN_USERS;
  process.env.ADMIN_USERS = "Admin";
});
afterAll(() => {
  if (prevAdmins === undefined) delete process.env.ADMIN_USERS;
  else process.env.ADMIN_USERS = prevAdmins;
});

describe("Extensions admin API", () => {
  test("管理 API は要ログイン・要管理者", async () => {
    expect((await request(app).get("/extensions/admin")).status).toBe(401);
    expect((await request(app).get("/extensions/admin").set(as("alice"))).status).toBe(403);
    expect((await upload(bundleFixture("route_forbidden").archive, "alice")).status).toBe(403);
    // 管理者のユーザー名は大文字小文字を区別しない
    expect((await request(app).get("/extensions/admin").set(as("admin"))).status).toBe(200);
  });

  test("インストールすると登録され、一覧・ファイル配信・部屋作成の可否に反映される", async () => {
    const { manifest, archive } = bundleFixture("route_counter");
    const res = await upload(archive);
    expect(res.status).toBe(201);
    expect(res.body.extension).toMatchObject({
      id: "@test/route_counter",
      source: "store",
      enabled: true,
      installedBy: "admin",
    });
    expect(res.body.reports).toEqual([
      expect.objectContaining({ type: "route_counter", ok: true }),
    ]);

    expect(gameRegistry.getDefinition("route_counter")?.name).toBe("Counter");
    expect(isGameTypeCreatable("route_counter")).toBe(true);

    const list = await request(app).get("/extensions");
    const item = list.body.find(
      (b: { manifest: { id: string } }) => b.manifest.id === "@test/route_counter",
    );
    expect(item.manifest).toEqual(manifest);

    const file = await request(app).get(`${item.baseUrl}index.js`);
    expect(file.status).toBe(200);
    expect(file.text).toContain("route_counter");
    // manifest に無いファイル・バンドルの外は配らない
    expect((await request(app).get(`${item.baseUrl}secret.js`)).status).toBe(404);
    expect((await request(app).get(`${item.baseUrl}..%2F..%2Fpackage.json`)).status).toBe(404);
    expect((await request(app).get("/extensions/files/nope/index.js")).status).toBe(404);
  });

  test("同じ拡張機能・登録済みの type と重なるもの・壊れたものは入れない", async () => {
    const again = await upload(bundleFixture("route_counter").archive);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("ALREADY_INSTALLED");

    const clash = await upload(bundleFixture("tictactoe", { id: "@test/clash" }).archive);
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("TYPE_CONFLICT");

    const newer = await upload(bundleFixture("route_newer", { sdk: "99.0.0" }).archive);
    expect(newer.status).toBe(422);
    expect(newer.body.code).toBe("INCOMPATIBLE_SDK");

    const garbage = await upload(new TextEncoder().encode("not a zip"));
    expect(garbage.status).toBe(400);
    expect(garbage.body.code).toBe("INVALID_ARCHIVE");
  });

  test("適合性テストに通らないゲームは入れず、理由を返す", async () => {
    const res = await upload(
      bundleFixture("route_random", { reducePrelude: "Math.random();" }).archive,
    );
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("CONFORMANCE_FAILED");
    const failed = res.body.details[0].checks.filter((c: { ok: boolean }) => !c.ok);
    expect(failed.map((c: { name: string }) => c.name)).toContain("noMathRandom");
    expect(gameRegistry.getDefinition("route_random")).toBeUndefined();
    expect(await extensionRepo.get("@test/route_random")).toBeNull();
  });

  test("無効にすると一覧から消えて部屋を作れなくなり、有効に戻せる", async () => {
    const off = await request(app)
      .patch("/extensions/admin")
      .set(as("admin"))
      .send({ id: "@test/route_counter", enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
    expect(isGameTypeCreatable("route_counter")).toBe(false);
    const list = await request(app).get("/extensions");
    expect(list.body.map((b: { manifest: { id: string } }) => b.manifest.id)).not.toContain(
      "@test/route_counter",
    );
    // 管理画面には無効なものも出る
    const admin = await request(app).get("/extensions/admin").set(as("admin"));
    expect(admin.body.find((b: { id: string }) => b.id === "@test/route_counter").enabled).toBe(
      false,
    );

    const on = await request(app)
      .patch("/extensions/admin")
      .set(as("admin"))
      .send({ id: "@test/route_counter", enabled: true });
    expect(on.body.enabled).toBe(true);
    expect(isGameTypeCreatable("route_counter")).toBe(true);

    const missing = await request(app)
      .patch("/extensions/admin")
      .set(as("admin"))
      .send({ id: "@test/none", enabled: false });
    expect(missing.status).toBe(404);
  });

  test("別のインスタンスがストアに入れた拡張機能は、知らないゲームに出会ったときに読み込む", async () => {
    const { manifest, archive } = bundleFixture("route_remote");
    const now = new Date().toISOString();
    await extensionRepo.create(
      {
        id: manifest.id,
        version: manifest.version,
        manifest,
        sha256: unpackExtensionArchive(archive, Number.MAX_SAFE_INTEGER).sha256,
        enabled: true,
        installedBy: "other-instance",
        installedAt: now,
        updatedAt: now,
      },
      archive,
    );
    expect(gameRegistry.getDefinition("route_remote")).toBeUndefined();
    expect(await ensureGameType("route_remote")).toBe(true);
    expect(isGameTypeCreatable("route_remote")).toBe(true);
    expect(await ensureGameType("route_never_installed")).toBe(false);
  });
});

describe("runConformanceInWorker", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "uge-conformance-"));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("終わらないルールは制限時間で打ち切る", async () => {
    const { archive } = bundleFixture("worker_loop", { reducePrelude: "while (true) {}" });
    const root = join(dir, "loop");
    await writeUnpackedBundle(unpackExtensionArchive(archive, Number.MAX_SAFE_INTEGER), root);
    const started = Date.now();
    await expect(runConformanceInWorker(root, 1500)).rejects.toBeInstanceOf(
      ConformanceTimeoutError,
    );
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);
});
