// apps/backend/auth/MongoUserRepository.ts
import { MongoClient, MongoServerError, type Db } from "mongodb";
import { randomUUID } from "crypto";
import type {
  AuthProvider,
  IUserRepository,
  NewUser,
  UserIdentity,
  UserRecord,
} from "@engine/backend/auth/types";

/** MongoDB の重複キーエラー（unique index 違反） */
const DUPLICATE_KEY_ERROR = 11000;

/**
 * `users` コレクションのドキュメント（`_id` = UserRecord.id）。
 * interface + `extends Document` にすると index signature のせいで `$push` などの更新演算子の型が崩れるので、
 * 型エイリアス（暗黙の index signature を持つ）で書く。
 */
type UserDocument = {
  _id: string;
  username: string;
  usernameLower: string;
  passwordHash: string | null;
  identities: UserIdentity[];
  createdAt: Date;
};

const toRecord = (doc: UserDocument): UserRecord => ({
  id: doc._id,
  username: doc.username,
  usernameLower: doc.usernameLower,
  passwordHash: doc.passwordHash ?? null,
  identities: doc.identities ?? [],
  createdAt: doc.createdAt.toISOString(),
});

/**
 * MongoDB（`game_platform.users`）にユーザーを保存する実装。
 * ユーザー名の一意性は `usernameLower` の unique index で保証する（複数インスタンスから同時に登録されても片方だけ通る）。
 */
export class MongoUserRepository implements IUserRepository {
  private readonly client: MongoClient;
  private readonly db: Db;
  private indexesReady: Promise<void> | null = null;

  constructor(mongoUrl: string) {
    this.client = new MongoClient(mongoUrl);
    this.db = this.client.db("game_platform");
  }

  private get collection() {
    return this.db.collection<UserDocument>("users");
  }

  /** インデックスは最初のアクセス時に 1 回だけ作る（失敗したら次回また試す） */
  private ensureIndexes(): Promise<void> {
    if (!this.indexesReady) {
      this.indexesReady = (async () => {
        await this.collection.createIndex({ usernameLower: 1 }, { unique: true });
        await this.collection.createIndex(
          { "identities.provider": 1, "identities.subject": 1 },
          { sparse: true },
        );
      })().catch((err) => {
        this.indexesReady = null;
        throw err;
      });
    }
    return this.indexesReady;
  }

  async createUser(user: NewUser): Promise<UserRecord | null> {
    await this.ensureIndexes();
    const doc: UserDocument = {
      _id: randomUUID(),
      username: user.username,
      usernameLower: user.username.toLowerCase(),
      passwordHash: user.passwordHash,
      identities: user.identities ? [...user.identities] : [],
      createdAt: new Date(),
    };
    try {
      await this.collection.insertOne(doc);
    } catch (err) {
      if (err instanceof MongoServerError && err.code === DUPLICATE_KEY_ERROR) return null;
      throw err;
    }
    return toRecord(doc);
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    await this.ensureIndexes();
    const doc = await this.collection.findOne({ usernameLower: username.toLowerCase() });
    return doc ? toRecord(doc) : null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    await this.ensureIndexes();
    const doc = await this.collection.findOne({ _id: id });
    return doc ? toRecord(doc) : null;
  }

  async findByIdentity(provider: AuthProvider, subject: string): Promise<UserRecord | null> {
    await this.ensureIndexes();
    const doc = await this.collection.findOne({
      identities: { $elemMatch: { provider, subject } },
    });
    return doc ? toRecord(doc) : null;
  }

  async linkIdentity(userId: string, identity: UserIdentity): Promise<boolean> {
    await this.ensureIndexes();
    const result = await this.collection.updateOne(
      { _id: userId },
      { $push: { identities: { ...identity } } },
    );
    return result.matchedCount > 0;
  }
}
