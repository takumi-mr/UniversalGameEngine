// 拡張機能のリポジトリ（ストア）: 管理者がカタログの URL を足すと、ストアの一覧にインストール済みかどうかつきで並び、
// 選んだ版の .ugex を取ってきてアップロードと同じ検査を通してインストールできる。
// カタログは手元の HTTP サーバー（Bun.serve）で配る
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import request from "supertest";
import express from "express";
import { createHash } from "node:crypto";
import extensionsRoutes from "@engine/backend/routes/extensions";
import { signUserToken } from "@engine/backend/auth/token";
import { gameRegistry } from "@engine/extension-host";
import { extensionRepo } from "@engine/backend/extensions/extensionStore";
import { InMemoryExtensionRepository } from "@engine/backend/extensions/InMemoryExtensionRepository";
import { clearRepositoryCache } from "@engine/backend/extensions/repositories";
import {
  bundleFixture,
  TEST_TRUSTED_KEYS,
} from "@engine/backend/extensions/__fixtures__/bundleFixture";
import { SDK_VERSION } from "@engine/sdk/extension/bundle";
import { REPOSITORY_FORMAT, type RepositoryIndex } from "@engine/sdk/extension/repository";

const app = express();
app.use(express.json());
app.use("/extensions", extensionsRoutes);

const as = (userId: string) => ({ Authorization: `Bearer ${signUserToken(userId)}` });
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

const ID = "@test/repo_store";
const TYPE = "repo_store_game";

/** 配るファイル（パス → 中身）と、届いた Authorization（パス → 値） */
const files = new Map<string, Uint8Array | string>();
const seenAuth = new Map<string, string | null>();
let server: ReturnType<typeof Bun.serve>;
let base: string;

const v1 = bundleFixture(TYPE, { id: ID, version: "1.0.0", name: "Store Game" });
const v2 = bundleFixture(TYPE, { id: ID, version: "1.1.0", name: "Store Game" });
const future = bundleFixture("repo_store_future", { id: "@test/repo_future", sdk: "99.0.0" });

const version = (archive: Uint8Array, v: string, url: string, sdk = SDK_VERSION) => ({
  version: v,
  sdk,
  url,
  sha256: sha256(archive),
  size: archive.byteLength,
  games: [{ type: TYPE, version: "1.0.0", name: "Store Game", emoji: "🔢" }],
});

function serveIndex(index: RepositoryIndex, path = "/repo/uge-repository.json") {
  files.set(path, JSON.stringify(index));
}

const ENV_KEYS = [
  "ADMIN_USERS",
  "EXTENSION_TRUSTED_KEYS",
  "EXTENSION_REPOSITORIES",
  "EXTENSION_REPOSITORY_ALLOW_PRIVATE",
] as const;
const prevEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};
beforeAll(() => {
  for (const key of ENV_KEYS) prevEnv[key] = process.env[key];
  process.env.ADMIN_USERS = "admin";
  process.env.EXTENSION_TRUSTED_KEYS = TEST_TRUSTED_KEYS;
  delete process.env.EXTENSION_REPOSITORIES;
  // テストのリポジトリは 127.0.0.1 に置くので、内側のアドレスを許す（既定の挙動は下の「内側のアドレス」で確かめる）
  process.env.EXTENSION_REPOSITORY_ALLOW_PRIVATE = "true";
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const { pathname } = new URL(req.url);
      seenAuth.set(pathname, req.headers.get("authorization"));
      if (pathname === "/redirect/other.ugex") {
        return Response.redirect(`http://localhost:${server.port}/repo/v1.ugex`, 302);
      }
      const body = files.get(pathname);
      if (body === undefined) return new Response("not found", { status: 404 });
      // slice() で ArrayBuffer の上のコピーにする（Response は SharedArrayBuffer の上のものを受け付けない型）
      return new Response(typeof body === "string" ? body : body.slice());
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => {
  void server.stop(true);
  for (const key of ENV_KEYS) {
    if (prevEnv[key] === undefined) delete process.env[key];
    else process.env[key] = prevEnv[key];
  }
});
beforeEach(async () => {
  files.clear();
  seenAuth.clear();
  clearRepositoryCache();
  for (const s of await extensionRepo.listSources()) await extensionRepo.deleteSource(s.url);
  files.set("/repo/v1.ugex", v1.archive);
  files.set("/repo/v2.ugex", v2.archive);
  files.set("/repo/future.ugex", future.archive);
  serveIndex({
    format: REPOSITORY_FORMAT,
    name: "Test repository",
    extensions: [
      { id: ID, description: "count to 5", versions: [version(v1.archive, "1.0.0", "v1.ugex")] },
      {
        id: "@test/repo_future",
        versions: [{ ...version(future.archive, "1.0.0", "future.ugex", "99.0.0") }],
      },
    ],
  });
});

const indexUrl = () => `${base}/repo/uge-repository.json`;
const addRepo = (body: Record<string, unknown>) =>
  request(app).post("/extensions/admin/repositories").set(as("admin")).send(body);

describe("Extension repositories (store)", () => {
  test("要ログイン・要管理者", async () => {
    expect((await request(app).get("/extensions/admin/catalog")).status).toBe(401);
    expect((await request(app).get("/extensions/admin/catalog").set(as("alice"))).status).toBe(403);
    const add = await request(app)
      .post("/extensions/admin/repositories")
      .set(as("alice"))
      .send({ url: indexUrl() });
    expect(add.status).toBe(403);
  });

  test("リポジトリを足す: URL・カタログを確かめ、重複は断り、トークンは返さない", async () => {
    expect((await addRepo({ url: "file:///etc/passwd" })).body.code).toBe("INVALID_URL");
    expect((await addRepo({ url: `${base}/missing.json` })).body.code).toBe(
      "REPOSITORY_FETCH_FAILED",
    );
    files.set("/bad.json", "{}");
    expect((await addRepo({ url: `${base}/bad.json` })).body.code).toBe("INVALID_REPOSITORY");
    expect(await extensionRepo.listSources()).toEqual([]);

    const res = await addRepo({ url: indexUrl(), name: "Mine", token: "secret" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      url: indexUrl(),
      name: "Mine",
      origin: "admin",
      hasToken: true,
      addedBy: "admin",
    });
    expect(JSON.stringify(res.body)).not.toContain("secret");
    // トークンはカタログと同じオリジンに付ける
    expect(seenAuth.get("/repo/uge-repository.json")).toBe("Bearer secret");
    expect((await addRepo({ url: indexUrl() })).status).toBe(409);

    const list = await request(app).get("/extensions/admin/repositories").set(as("admin"));
    expect(list.body).toEqual([expect.objectContaining({ url: indexUrl(), hasToken: true })]);
  });

  test("ストアの一覧から入れる → インストール済み → 新しい版が載ると更新", async () => {
    expect((await addRepo({ url: indexUrl() })).status).toBe(201);
    const catalog = await request(app).get("/extensions/admin/catalog").set(as("admin"));
    expect(catalog.status).toBe(200);
    expect(catalog.body.repositories).toEqual([
      expect.objectContaining({ url: indexUrl(), ok: true, title: "Test repository", count: 2 }),
    ]);
    const entry = catalog.body.extensions.find((e: { id: string }) => e.id === ID);
    expect(entry).toMatchObject({
      repositoryName: "Test repository",
      name: "Store Game",
      description: "count to 5",
      status: "available",
      installed: null,
      latest: { version: "1.0.0", compatible: true },
    });
    // このホストより新しい SDK で作ったものは入れられない
    const futureEntry = catalog.body.extensions.find(
      (e: { id: string }) => e.id === "@test/repo_future",
    );
    expect(futureEntry).toMatchObject({ status: "incompatible", latest: { compatible: false } });
    const refused = await request(app)
      .post("/extensions/admin/catalog/install")
      .set(as("admin"))
      .send({ repository: indexUrl(), id: "@test/repo_future" });
    expect(refused.body.code).toBe("NO_COMPATIBLE_VERSION");

    const install = await request(app)
      .post("/extensions/admin/catalog/install")
      .set(as("admin"))
      .send({ repository: indexUrl(), id: ID });
    expect(install.status).toBe(201);
    expect(install.body.extension).toMatchObject({
      id: ID,
      version: "1.0.0",
      installedBy: "admin",
    });
    expect(gameRegistry.getDefinition(TYPE)?.name).toBe("Store Game");

    const after = await request(app).get("/extensions/admin/catalog").set(as("admin"));
    expect(after.body.extensions.find((e: { id: string }) => e.id === ID)).toMatchObject({
      status: "installed",
      installed: { versions: ["1.0.0"], activeVersion: "1.0.0", enabled: true, source: "store" },
    });

    // 新しい版がカタログに載る（覚えたカタログは refresh で読み直す）
    serveIndex({
      format: REPOSITORY_FORMAT,
      name: "Test repository",
      extensions: [
        {
          id: ID,
          versions: [
            version(v1.archive, "1.0.0", "v1.ugex"),
            version(v2.archive, "1.1.0", `${base}/repo/v2.ugex`),
          ],
        },
      ],
    });
    const cached = await request(app).get("/extensions/admin/catalog").set(as("admin"));
    expect(cached.body.extensions.find((e: { id: string }) => e.id === ID).status).toBe(
      "installed",
    );
    const refreshed = await request(app)
      .get("/extensions/admin/catalog?refresh=1")
      .set(as("admin"));
    const updatable = refreshed.body.extensions.find((e: { id: string }) => e.id === ID);
    expect(updatable).toMatchObject({ status: "update", latest: { version: "1.1.0" } });
    expect(updatable.versions.map((v: { version: string }) => v.version)).toEqual([
      "1.1.0",
      "1.0.0",
    ]);

    const update = await request(app)
      .post("/extensions/admin/catalog/install")
      .set(as("admin"))
      .send({ repository: indexUrl(), id: ID });
    expect(update.status).toBe(201);
    expect(update.body.extension).toMatchObject({ version: "1.1.0", active: true });

    // 入れた版をもう一度は入れない
    const again = await request(app)
      .post("/extensions/admin/catalog/install")
      .set(as("admin"))
      .send({ repository: indexUrl(), id: ID, version: "1.0.0" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("ALREADY_INSTALLED");
  });

  test("カタログの sha256・id と中身が食い違うもの、カタログに無いもの、登録していないリポジトリは入れない", async () => {
    const other = bundleFixture("repo_store_other", { id: "@test/repo_other" });
    files.set("/repo/other.ugex", other.archive);
    serveIndex({
      format: REPOSITORY_FORMAT,
      name: "Broken",
      extensions: [
        {
          id: "@test/repo_other",
          versions: [{ ...version(other.archive, "1.0.0", "other.ugex"), sha256: "0".repeat(64) }],
        },
        // 中身は別の拡張機能
        { id: "@test/repo_liar", versions: [version(other.archive, "1.0.0", "other.ugex")] },
      ],
    });
    expect((await addRepo({ url: indexUrl() })).status).toBe(201);
    const install = (body: Record<string, unknown>) =>
      request(app)
        .post("/extensions/admin/catalog/install")
        .set(as("admin"))
        .send({ repository: indexUrl(), ...body });

    expect((await install({ id: "@test/repo_other" })).body.code).toBe("CHECKSUM_MISMATCH");
    expect((await install({ id: "@test/repo_liar" })).body.code).toBe("INDEX_MISMATCH");
    expect((await install({ id: "@test/nope" })).body.code).toBe("NOT_IN_REPOSITORY");
    expect(
      (await install({ id: "@test/repo_other", repository: `${base}/unknown.json` })).body.code,
    ).toBe("REPOSITORY_NOT_FOUND");
    expect(gameRegistry.getDefinition("repo_store_other")).toBeUndefined();
  });

  test("トークンは別のオリジンへのリダイレクトには付けない", async () => {
    const other = bundleFixture("repo_store_redirect", { id: "@test/repo_redirect" });
    files.set("/repo/v1.ugex", other.archive);
    serveIndex({
      format: REPOSITORY_FORMAT,
      name: "Redirect",
      extensions: [
        {
          id: "@test/repo_redirect",
          versions: [
            {
              ...version(other.archive, "1.0.0", "../redirect/other.ugex"),
              games: [{ type: "repo_store_redirect", version: "1.0.0", name: "Counter" }],
            },
          ],
        },
      ],
    });
    expect((await addRepo({ url: indexUrl(), token: "secret" })).status).toBe(201);
    const res = await request(app)
      .post("/extensions/admin/catalog/install")
      .set(as("admin"))
      .send({ repository: indexUrl(), id: "@test/repo_redirect" });
    expect(res.status).toBe(201);
    expect(seenAuth.get("/redirect/other.ugex")).toBe("Bearer secret");
    // 127.0.0.1 → localhost は別のオリジン
    expect(seenAuth.get("/repo/v1.ugex")).toBeNull();
  });

  test("読めないリポジトリは一覧に理由を出す。環境変数のリポジトリは外せず、足したものは外せる", async () => {
    process.env.EXTENSION_REPOSITORIES = `${base}/env-missing.json`;
    try {
      expect((await addRepo({ url: indexUrl() })).status).toBe(201);
      const catalog = await request(app).get("/extensions/admin/catalog").set(as("admin"));
      expect(catalog.body.repositories).toEqual([
        expect.objectContaining({
          origin: "env",
          ok: false,
          error: expect.stringContaining("404"),
        }),
        expect.objectContaining({ origin: "admin", ok: true }),
      ]);
      const fixed = await request(app)
        .delete("/extensions/admin/repositories")
        .query({ url: `${base}/env-missing.json` })
        .set(as("admin"));
      expect(fixed.status).toBe(409);
      expect(fixed.body.code).toBe("REPOSITORY_FIXED");

      const removed = await request(app)
        .delete("/extensions/admin/repositories")
        .query({ url: indexUrl() })
        .set(as("admin"));
      expect(removed.status).toBe(204);
      expect(await extensionRepo.listSources()).toEqual([]);
      const missing = await request(app)
        .delete("/extensions/admin/repositories")
        .query({ url: indexUrl() })
        .set(as("admin"));
      expect(missing.status).toBe(404);
    } finally {
      delete process.env.EXTENSION_REPOSITORIES;
    }
  });
});

describe("Extension repositories: 内側のアドレス（SSRF）", () => {
  beforeEach(() => {
    delete process.env.EXTENSION_REPOSITORY_ALLOW_PRIVATE;
  });
  afterAll(() => {
    process.env.EXTENSION_REPOSITORY_ALLOW_PRIVATE = "true";
  });

  test("管理画面からは、ループバック・プライベート・メタデータのアドレスを足せない（取りに行きもしない）", async () => {
    for (const url of [
      indexUrl(),
      `http://localhost:${server.port}/repo/uge-repository.json`,
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/uge-repository.json",
      "http://[::1]:6379/",
    ]) {
      const res = await addRepo({ url });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("REPOSITORY_INTERNAL_ADDRESS");
    }
    expect(seenAuth.size).toBe(0);
    expect(await extensionRepo.listSources()).toEqual([]);
  });

  test("足した後で内側を指すようになったリポジトリからは入れない（取りに行くたびに確かめる）", async () => {
    // 足したときは許し、後で許さなくする（DNS の向き先が内側に変わったリポジトリと同じ）
    process.env.EXTENSION_REPOSITORY_ALLOW_PRIVATE = "true";
    expect((await addRepo({ url: indexUrl() })).status).toBe(201);
    delete process.env.EXTENSION_REPOSITORY_ALLOW_PRIVATE;
    const res = await request(app)
      .post("/extensions/admin/catalog/install")
      .set(as("admin"))
      .send({ repository: indexUrl(), id: ID });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("REPOSITORY_INTERNAL_ADDRESS");
  });

  test("環境変数 EXTENSION_REPOSITORIES のリポジトリは運用者が決めたものなので、内側でも読む", async () => {
    process.env.EXTENSION_REPOSITORIES = indexUrl();
    try {
      const catalog = await request(app).get("/extensions/admin/catalog").set(as("admin"));
      expect(catalog.body.repositories).toEqual([
        expect.objectContaining({ origin: "env", ok: true }),
      ]);
    } finally {
      delete process.env.EXTENSION_REPOSITORIES;
    }
  });
});

describe("InMemoryExtensionRepository sources", () => {
  test("url ごとに 1 件で、書き換え・削除できる", async () => {
    const repo = new InMemoryExtensionRepository();
    const source = { url: "https://example.com/a.json", addedBy: "admin", addedAt: "2026-01-01" };
    await repo.putSource(source);
    await repo.putSource({ ...source, name: "A" });
    expect(await repo.listSources()).toEqual([{ ...source, name: "A" }]);
    expect(await repo.deleteSource(source.url)).toBe(true);
    expect(await repo.deleteSource(source.url)).toBe(false);
  });
});
