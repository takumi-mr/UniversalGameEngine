import { beforeEach, describe, expect, mock, test } from "bun:test";

// mongodb ドライバをモックする（実 DB には繋がない）。
// HybridGameRepository.test.ts と同様、mock.module はプロセス全体に効くので必要な export をすべて用意する
const mockInsertOne = mock();
const mockFindOne = mock();
const mockUpdateOne = mock();
const mockFindOneAndUpdate = mock();
const mockFindToArray = mock();
const mockFindSort = mock((_sort: unknown) => ({ toArray: mockFindToArray }));
const mockFind = mock((_filter: unknown) => ({ sort: mockFindSort }));
const mockCreateIndex = mock(async () => "ok");

class MockMongoServerError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

mock.module("mongodb", () => ({
  MongoClient: class MockMongoClient {
    db() {
      return {
        collection: () => ({
          insertOne: mockInsertOne,
          findOne: mockFindOne,
          updateOne: mockUpdateOne,
          findOneAndUpdate: mockFindOneAndUpdate,
          find: mockFind,
          createIndex: mockCreateIndex,
        }),
      };
    }
  },
  MongoServerError: MockMongoServerError,
}));

const { MongoUserRepository } = await import("@engine/backend/auth/MongoUserRepository");

describe("MongoUserRepository", () => {
  beforeEach(() => {
    mockInsertOne.mockReset();
    mockFindOne.mockReset();
    mockUpdateOne.mockReset();
    mockFindOneAndUpdate.mockReset();
    mockFindToArray.mockReset();
    mockFind.mockClear();
    mockFindSort.mockClear();
    mockCreateIndex.mockClear();
  });

  test("createUser は usernameLower と identities を付けて insert し、unique index を 1 回だけ作る", async () => {
    const repo = new MongoUserRepository("mongodb://mock");
    mockInsertOne.mockResolvedValue({ acknowledged: true });

    const user = await repo.createUser({ username: "Alice", passwordHash: "h" });
    expect(user).toMatchObject({ username: "Alice", usernameLower: "alice", passwordHash: "h" });
    expect(user!.identities).toEqual([]);
    const doc = mockInsertOne.mock.calls[0]![0] as Record<string, unknown>;
    expect(doc._id).toBe(user!.id);
    expect(doc.usernameLower).toBe("alice");
    expect(doc.createdAt).toBeInstanceOf(Date);

    await repo.createUser({ username: "Bob", passwordHash: "h" });
    // usernameLower の unique index + identities の index + 管理者の index、それぞれ 1 回
    expect(mockCreateIndex).toHaveBeenCalledTimes(3);
    const firstIndex: unknown[] = mockCreateIndex.mock.calls[0]!;
    expect(firstIndex).toEqual([{ usernameLower: 1 }, { unique: true }]);
  });

  test("createUser は重複キー（unique index 違反）なら null、それ以外のエラーは投げる", async () => {
    const repo = new MongoUserRepository("mongodb://mock");
    mockInsertOne.mockRejectedValueOnce(new MockMongoServerError("E11000 duplicate key", 11000));
    expect(await repo.createUser({ username: "alice", passwordHash: "h" })).toBeNull();

    mockInsertOne.mockRejectedValueOnce(new Error("connection lost"));
    await expect(repo.createUser({ username: "alice", passwordHash: "h" })).rejects.toThrow(
      "connection lost",
    );
  });

  test("findByUsername は小文字化して引き、ドキュメントを UserRecord に変換する", async () => {
    const repo = new MongoUserRepository("mongodb://mock");
    const createdAt = new Date("2026-01-02T03:04:05.000Z");
    mockFindOne.mockResolvedValue({
      _id: "id-1",
      username: "Alice",
      usernameLower: "alice",
      passwordHash: "h",
      identities: [],
      createdAt,
    });
    const user = await repo.findByUsername("ALICE");
    expect(mockFindOne.mock.calls[0]![0]).toEqual({ usernameLower: "alice" });
    expect(user).toEqual({
      id: "id-1",
      username: "Alice",
      usernameLower: "alice",
      passwordHash: "h",
      identities: [],
      createdAt: "2026-01-02T03:04:05.000Z",
    });

    mockFindOne.mockResolvedValue(null);
    expect(await repo.findByUsername("nobody")).toBeNull();
  });

  test("findByIdentity / linkIdentity", async () => {
    const repo = new MongoUserRepository("mongodb://mock");
    mockFindOne.mockResolvedValue(null);
    expect(await repo.findByIdentity("password", "sub")).toBeNull();
    expect(mockFindOne.mock.calls[0]![0]).toEqual({
      identities: { $elemMatch: { provider: "password", subject: "sub" } },
    });

    mockUpdateOne.mockResolvedValue({ matchedCount: 1 });
    const identity = { provider: "password" as const, subject: "sub", linkedAt: "now" };
    expect(await repo.linkIdentity("id-1", identity)).toBe(true);
    expect(mockUpdateOne.mock.calls[0]).toEqual([
      { _id: "id-1" },
      { $push: { identities: identity } },
    ]);
    mockUpdateOne.mockResolvedValue({ matchedCount: 0 });
    expect(await repo.linkIdentity("nope", identity)).toBe(false);
  });

  test("setAdmin は admin を $set / $unset し、listAdmins は任命された人を古い順に引く", async () => {
    const repo = new MongoUserRepository("mongodb://mock");
    const grantedAt = "2026-02-03T04:05:06.000Z";
    const doc = {
      _id: "id-1",
      username: "Alice",
      usernameLower: "alice",
      passwordHash: "h",
      identities: [],
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      admin: { grantedBy: "root", grantedAt: new Date(grantedAt) },
    };
    mockFindOneAndUpdate.mockResolvedValue(doc);
    const user = await repo.setAdmin("ALICE", { grantedBy: "root", grantedAt });
    expect(user?.admin).toEqual({ grantedBy: "root", grantedAt });
    expect(mockFindOneAndUpdate.mock.calls[0]!.slice(0, 2)).toEqual([
      { usernameLower: "alice" },
      { $set: { admin: { grantedBy: "root", grantedAt: new Date(grantedAt) } } },
    ]);

    mockFindOneAndUpdate.mockResolvedValue(null);
    expect(await repo.setAdmin("nobody", null)).toBeNull();
    expect(mockFindOneAndUpdate.mock.calls[1]![1]).toEqual({ $unset: { admin: "" } });

    mockFindToArray.mockResolvedValue([doc]);
    const admins = await repo.listAdmins();
    expect(admins.map((u) => u.username)).toEqual(["Alice"]);
    expect(mockFind.mock.calls[0]).toEqual([{ admin: { $exists: true } }]);
    expect(mockFindSort.mock.calls[0]).toEqual([{ "admin.grantedAt": 1 }]);
  });
});
