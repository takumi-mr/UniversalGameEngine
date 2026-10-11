// apps/backend/auth/MongoUserRepository.ts
import { MongoClient, MongoServerError, type Db } from "mongodb";
import { randomUUID } from "crypto";
import type {
  AdminGrant,
  AuthProvider,
  IUserRepository,
  LeaderboardEntry,
  NewUser,
  UserGameRating,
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
  ratings?: Record<string, UserGameRating>;
  admin?: { grantedBy: string; grantedAt: Date };
};

const toRecord = (doc: UserDocument): UserRecord => ({
  id: doc._id,
  username: doc.username,
  usernameLower: doc.usernameLower,
  passwordHash: doc.passwordHash ?? null,
  identities: doc.identities ?? [],
  createdAt: doc.createdAt.toISOString(),
  ratings: doc.ratings ? structuredClone(doc.ratings) : undefined,
  ...(doc.admin
    ? { admin: { grantedBy: doc.admin.grantedBy, grantedAt: doc.admin.grantedAt.toISOString() } }
    : {}),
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
        await this.collection.createIndex({ "admin.grantedAt": 1 }, { sparse: true });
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

  async setPasswordHash(username: string, passwordHash: string): Promise<boolean> {
    await this.ensureIndexes();
    const result = await this.collection.updateOne(
      { usernameLower: username.toLowerCase() },
      { $set: { passwordHash } },
    );
    return result.matchedCount > 0;
  }

  async linkIdentity(userId: string, identity: UserIdentity): Promise<boolean> {
    await this.ensureIndexes();
    const result = await this.collection.updateOne(
      { _id: userId },
      { $push: { identities: { ...identity } } },
    );
    return result.matchedCount > 0;
  }

  async getRatings(username: string): Promise<Record<string, UserGameRating>> {
    await this.ensureIndexes();
    const doc = await this.collection.findOne(
      { usernameLower: username.toLowerCase() },
      { projection: { ratings: 1 } },
    );
    return doc?.ratings ?? {};
  }

  async updateRating(
    username: string,
    gameType: string,
    change: { newRating: number; outcome: "win" | "loss" | "draw"; newRatingDeviation?: number },
  ): Promise<UserGameRating | null> {
    await this.ensureIndexes();
    const now = new Date().toISOString();
    const doc = await this.collection.findOne({ usernameLower: username.toLowerCase() });
    if (!doc) return null;

    const current: UserGameRating = doc.ratings?.[gameType] ?? {
      rating: 1500,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      lastUpdated: now,
    };

    const rd = change.newRatingDeviation ?? current.ratingDeviation;

    const updated: UserGameRating = {
      rating: change.newRating,
      gamesPlayed: current.gamesPlayed + 1,
      wins: current.wins + (change.outcome === "win" ? 1 : 0),
      losses: current.losses + (change.outcome === "loss" ? 1 : 0),
      draws: current.draws + (change.outcome === "draw" ? 1 : 0),
      lastUpdated: now,
      ...(rd !== undefined ? { ratingDeviation: rd } : {}),
    };

    await this.collection.updateOne(
      { usernameLower: username.toLowerCase() },
      { $set: { [`ratings.${gameType}`]: updated } },
    );

    return updated;
  }

  async getLeaderboard(gameType: string, limit = 20): Promise<LeaderboardEntry[]> {
    await this.ensureIndexes();
    const ratingField = `ratings.${gameType}.rating`;
    const cursor = this.collection
      .find({ [ratingField]: { $exists: true } })
      .sort({ [ratingField]: -1 })
      .limit(limit);

    const docs = await cursor.toArray();
    return docs.map((doc) => {
      const r = doc.ratings![gameType]!;
      return {
        username: doc.username,
        rating: r.rating,
        gamesPlayed: r.gamesPlayed,
        wins: r.wins,
        losses: r.losses,
        draws: r.draws,
        ratingDeviation: r.ratingDeviation,
      };
    });
  }

  async setAdmin(username: string, grant: AdminGrant | null): Promise<UserRecord | null> {
    await this.ensureIndexes();
    const doc = await this.collection.findOneAndUpdate(
      { usernameLower: username.toLowerCase() },
      grant
        ? {
            $set: {
              admin: { grantedBy: grant.grantedBy, grantedAt: new Date(grant.grantedAt) },
            },
          }
        : { $unset: { admin: "" } },
      { returnDocument: "after" },
    );
    return doc ? toRecord(doc) : null;
  }

  async listAdmins(): Promise<UserRecord[]> {
    await this.ensureIndexes();
    const docs = await this.collection
      .find({ admin: { $exists: true } })
      .sort({ "admin.grantedAt": 1 })
      .toArray();
    return docs.map(toRecord);
  }
}
