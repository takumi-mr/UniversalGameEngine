import { beforeEach, describe, expect, test } from "bun:test";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";

describe("InMemoryUserRepository", () => {
  let repo: InMemoryUserRepository;
  beforeEach(() => {
    repo = new InMemoryUserRepository();
  });

  test("createUser は id / createdAt を採番し、大文字小文字を無視した同名は拒否する", async () => {
    const user = await repo.createUser({ username: "Alice", passwordHash: "h" });
    expect(user).not.toBeNull();
    expect(user!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(user!.username).toBe("Alice");
    expect(user!.usernameLower).toBe("alice");
    expect(user!.identities).toEqual([]);
    expect(Number.isNaN(Date.parse(user!.createdAt))).toBe(false);

    expect(await repo.createUser({ username: "alice", passwordHash: "h2" })).toBeNull();
    expect(await repo.createUser({ username: "ALICE", passwordHash: "h2" })).toBeNull();
    expect(await repo.createUser({ username: "alice2", passwordHash: "h2" })).not.toBeNull();
  });

  test("findByUsername は大文字小文字を無視し、登録時の表記を返す", async () => {
    await repo.createUser({ username: "Alice", passwordHash: "h" });
    expect((await repo.findByUsername("ALICE"))?.username).toBe("Alice");
    expect(await repo.findByUsername("bob")).toBeNull();
  });

  test("findById / findByIdentity / linkIdentity（OAuth 用の口）", async () => {
    const user = (await repo.createUser({ username: "alice", passwordHash: null }))!;
    expect((await repo.findById(user.id))?.username).toBe("alice");
    expect(await repo.findById("nope")).toBeNull();

    expect(await repo.findByIdentity("password", "sub-1")).toBeNull();
    expect(
      await repo.linkIdentity(user.id, {
        provider: "password",
        subject: "sub-1",
        linkedAt: new Date().toISOString(),
      }),
    ).toBe(true);
    expect((await repo.findByIdentity("password", "sub-1"))?.id).toBe(user.id);
    expect(
      await repo.linkIdentity("nope", { provider: "password", subject: "x", linkedAt: "" }),
    ).toBe(false);
  });

  test("返すレコードは内部の状態と共有しない", async () => {
    const user = (await repo.createUser({ username: "alice", passwordHash: "h" }))!;
    user.identities.push({ provider: "password", subject: "tampered", linkedAt: "" });
    expect((await repo.findByUsername("alice"))!.identities).toEqual([]);
  });
});
