import { beforeEach, describe, expect, mock, test } from "bun:test";

// mongodb ドライバをモックする（実 DB には繋がない）。
// HybridGameRepository.test.ts と同様、mock.module はプロセス全体に効くので必要な export をすべて用意する
const mockInsertOne = mock();
const mockFindOne = mock();
const mockUpdateOne = mock();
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
    // usernameLower の unique index + identities の index、それぞれ 1 回
    expect(mockCreateIndex).toHaveBeenCalledTimes(2);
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
});
