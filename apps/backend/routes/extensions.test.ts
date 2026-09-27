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
import {
  createSession,
  dropLocalSession,
  ensureSession,
  sessionDefinition,
} from "@engine/backend/store/sessionStore";
import { UniversalEngine } from "@engine/shared/UniversalEngine";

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
    expect((await extensionRepo.listVersions()).some((r) => r.id === "@test/route_random")).toBe(
      false,
    );
  });

  test("無効にすると一覧から消えて部屋を作れなくなり、有効に戻せる", async () => {
    const off = await request(app)
      .patch("/extensions/admin")
      .set(as("admin"))
      .send({ id: "@test/route_counter", enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
    expect(isGameTypeCreatable("route_counter")).toBe(false);
    // 一覧には載るが、ゲーム一覧に出す現行（active）ではなくなる（進行中の部屋の画面のために配る）
    const list = await request(app).get("/extensions");
    expect(
      list.body.find((b: { manifest: { id: string } }) => b.manifest.id === "@test/route_counter")
        .active,
    ).toBe(false);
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
    await extensionRepo.createVersion(
      {
        id: manifest.id,
        version: manifest.version,
        manifest,
        sha256: unpackExtensionArchive(archive, Number.MAX_SAFE_INTEGER).sha256,
        installedBy: "other-instance",
        installedAt: now,
      },
      archive,
    );
    await extensionRepo.putState({
      id: manifest.id,
      enabled: true,
      activeVersion: manifest.version,
      updatedAt: now,
    });
    expect(gameRegistry.getDefinition("route_remote")).toBeUndefined();
    expect(await ensureGameType("route_remote")).toBe(true);
    expect(isGameTypeCreatable("route_remote")).toBe(true);
    expect(await ensureGameType("route_never_installed")).toBe(false);
  });
});

describe("拡張機能の版（更新・共存・戻す）", () => {
  const ID = "@test/versioned";
  const TYPE = "route_versioned";
  const v = (version: string, rulesVersion: string, name: string) =>
    bundleFixture(TYPE, { id: ID, version, rulesVersion, name }).archive;
  const patch = (body: Record<string, unknown>) =>
    request(app).patch("/extensions/admin").set(as("admin")).send(body);

  test("新しい版をアップロードすると現行になり、古い版は作成済みの部屋・リプレイのために残る", async () => {
    expect((await upload(v("1.0.0", "1.0.0", "Counter v1"))).status).toBe(201);
    const room = createSession(
      "versioned-room",
      new UniversalEngine(gameRegistry.getDefinition(TYPE)!.ruleset, {}),
      TYPE,
    );
    expect(room.server.rulesVersion).toBe("1.0.0");
    await room.server.commit();

    const up = await upload(v("2.0.0", "2.0.0", "Counter v2"));
    expect(up.status).toBe(201);
    expect(up.body.extension).toMatchObject({ id: ID, version: "2.0.0", active: true });

    // 新しい部屋・一覧は v2、v1 の記録は v1 の定義で動かす
    expect(gameRegistry.getDefinition(TYPE)?.name).toBe("Counter v2");
    expect(gameRegistry.resolveDefinition(TYPE, "1.0.0")?.name).toBe("Counter v1");
    expect(sessionDefinition(room)?.name).toBe("Counter v1");

    // 別のインスタンスで復元しても、部屋を作ったときの版のルールで動く
    dropLocalSession("versioned-room");
    const restored = await ensureSession("versioned-room");
    expect(restored).not.toBeNull();
    expect(sessionDefinition(restored!)?.name).toBe("Counter v1");

    // 配信の一覧: 全ての版が載り、現行だけが active
    const list = await request(app).get("/extensions");
    const mine = list.body
      .filter((b: { manifest: { id: string } }) => b.manifest.id === ID)
      .map((b: { manifest: { version: string }; active: boolean }) => [
        b.manifest.version,
        b.active,
      ]);
    expect(mine.sort()).toEqual([
      ["1.0.0", false],
      ["2.0.0", true],
    ]);
  });

  test("同じ版・古い版のアップロードは断る", async () => {
    const same = await upload(v("2.0.0", "2.0.0", "Counter v2"));
    expect(same.status).toBe(409);
    expect(same.body.code).toBe("ALREADY_INSTALLED");
    const older = await upload(v("1.5.0", "1.5.0", "Counter v1.5"));
    expect(older.status).toBe(409);
    expect(older.body.code).toBe("VERSION_NOT_NEWER");
  });

  test("インストール済みの版を現行に戻せる", async () => {
    const back = await patch({ id: ID, activeVersion: "1.0.0" });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ version: "1.0.0", active: true });
    expect(gameRegistry.getDefinition(TYPE)?.name).toBe("Counter v1");
    expect(isGameTypeCreatable(TYPE)).toBe(true);

    expect((await patch({ id: ID, activeVersion: "9.9.9" })).status).toBe(404);
    expect((await patch({ id: ID })).status).toBe(400);

    expect((await patch({ id: ID, activeVersion: "2.0.0" })).body.version).toBe("2.0.0");
    expect(gameRegistry.getDefinition(TYPE)?.name).toBe("Counter v2");
  });

  test("ルールの版を変えない更新（画面だけ）は同じ版の定義を置き換え、戻すと元の定義に戻る", async () => {
    const id = "@test/ui_only";
    const type = "route_ui_only";
    const make = (version: string, name: string) =>
      bundleFixture(type, { id, version, rulesVersion: "1.0.0", name }).archive;
    expect((await upload(make("1.0.0", "UI v1"))).status).toBe(201);
    expect((await upload(make("1.0.1", "UI v2"))).status).toBe(201);
    expect(gameRegistry.getDefinition(type)?.name).toBe("UI v2");
    expect(gameRegistry.resolveDefinition(type, "1.0.0")?.name).toBe("UI v2");

    await patch({ id, activeVersion: "1.0.0" });
    expect(gameRegistry.getDefinition(type)?.name).toBe("UI v1");
  });

  test("別の拡張機能と同じ type は、版が違っても入れない", async () => {
    const res = await upload(
      bundleFixture(TYPE, { id: "@test/impostor", rulesVersion: "3.0.0" }).archive,
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("TYPE_CONFLICT");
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
