// apps/backend/bots/HybridBotRepository.ts
import { MongoClient, type Db } from "mongodb";
import Redis from "ioredis";
import { randomUUID } from "crypto";
import type { BotPatch, BotRecord, IBotRepository, NewBot } from "@engine/backend/bots/types";

// Redis のキー設計
//   bot:online:{botId}   ServeBot ストリームが生きている印（TTL 付き。ストリームを持つインスタンスが延長する）
//   bot:forfeit          切断後の離席予約の ZSET（score = 実行予定時刻 epoch ms）
const ONLINE_KEY_PREFIX = "bot:online:";
const FORFEIT_ZSET_KEY = "bot:forfeit";

// 期限切れの予約を取り出して同時に削除する（HybridGameRepository の CLAIM_CLEANUPS_SCRIPT と同じ）
const CLAIM_DUE_SCRIPT = `
local due = redis.call("zrangebyscore", KEYS[1], "-inf", ARGV[1], "LIMIT", 0, 100)
for _, id in ipairs(due) do
  redis.call("zrem", KEYS[1], id)
end
return due`;

/**
 * `bots` コレクションのドキュメント（`_id` = BotRecord.id）。
 * interface + `extends Document` にすると更新演算子の型が崩れるので型エイリアスで書く（MongoUserRepository と同じ）
 */
type BotDocument = {
  _id: string;
  ownerUserId: string;
  name: string;
  gameTypes: string[];
  visibility: BotRecord["visibility"];
  tokenHash: string;
  createdAt: Date;
};

const toRecord = (doc: BotDocument): BotRecord => ({
  id: doc._id,
  ownerUserId: doc.ownerUserId,
  name: doc.name,
  gameTypes: doc.gameTypes ?? [],
  visibility: doc.visibility,
  tokenHash: doc.tokenHash,
  createdAt: doc.createdAt.toISOString(),
});

/** ボットの定義は MongoDB（`game_platform.bots`）、オンライン状態と離席予約は Redis */
export class HybridBotRepository implements IBotRepository {
  private readonly redis: Redis;
  private readonly client: MongoClient;
  private readonly db: Db;
  private indexesReady: Promise<void> | null = null;

  constructor(redisUrl: string, mongoUrl: string) {
    this.redis = new Redis(redisUrl);
    this.client = new MongoClient(mongoUrl);
    this.db = this.client.db("game_platform");
  }

  private get collection() {
    return this.db.collection<BotDocument>("bots");
  }

  private ensureIndexes(): Promise<void> {
    if (!this.indexesReady) {
      this.indexesReady = (async () => {
        await this.collection.createIndex({ tokenHash: 1 }, { unique: true });
        await this.collection.createIndex({ ownerUserId: 1 });
        await this.collection.createIndex({ visibility: 1, gameTypes: 1 });
      })().catch((err) => {
        this.indexesReady = null;
        throw err;
      });
    }
    return this.indexesReady;
  }

  async createBot(bot: NewBot): Promise<BotRecord> {
    await this.ensureIndexes();
    const doc: BotDocument = {
      _id: randomUUID(),
      ownerUserId: bot.ownerUserId,
      name: bot.name,
      gameTypes: [...bot.gameTypes],
      visibility: bot.visibility,
      tokenHash: bot.tokenHash,
      createdAt: new Date(),
    };
    await this.collection.insertOne(doc);
    return toRecord(doc);
  }

  async findById(id: string): Promise<BotRecord | null> {
    await this.ensureIndexes();
    const doc = await this.collection.findOne({ _id: id });
    return doc ? toRecord(doc) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<BotRecord | null> {
    await this.ensureIndexes();
    const doc = await this.collection.findOne({ tokenHash });
    return doc ? toRecord(doc) : null;
  }

  async listByOwner(ownerUserId: string): Promise<BotRecord[]> {
    await this.ensureIndexes();
    const docs = await this.collection.find({ ownerUserId }).sort({ createdAt: 1 }).toArray();
    return docs.map(toRecord);
  }

  async listPublic(gameType?: string): Promise<BotRecord[]> {
    await this.ensureIndexes();
    const filter = gameType
      ? { visibility: "public" as const, gameTypes: gameType }
      : { visibility: "public" as const };
    const docs = await this.collection.find(filter).sort({ createdAt: 1 }).toArray();
    return docs.map(toRecord);
  }

  async updateBot(id: string, patch: BotPatch): Promise<BotRecord | null> {
    await this.ensureIndexes();
    const $set: Partial<BotDocument> = {};
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.gameTypes !== undefined) $set.gameTypes = [...patch.gameTypes];
    if (patch.visibility !== undefined) $set.visibility = patch.visibility;
    if (patch.tokenHash !== undefined) $set.tokenHash = patch.tokenHash;
    const doc = await this.collection.findOneAndUpdate(
      { _id: id },
      { $set },
      { returnDocument: "after" },
    );
    return doc ? toRecord(doc) : null;
  }

  async deleteBot(id: string): Promise<boolean> {
    await this.ensureIndexes();
    const result = await this.collection.deleteOne({ _id: id });
    await this.redis
      .multi()
      .del(ONLINE_KEY_PREFIX + id)
      .zrem(FORFEIT_ZSET_KEY, id)
      .exec();
    return result.deletedCount > 0;
  }

  async touchOnline(botId: string, ttlMs: number): Promise<void> {
    await this.redis.set(ONLINE_KEY_PREFIX + botId, "1", "PX", ttlMs);
  }

  async setOffline(botId: string): Promise<void> {
    await this.redis.del(ONLINE_KEY_PREFIX + botId);
  }

  async filterOnline(botIds: string[]): Promise<Set<string>> {
    if (botIds.length === 0) return new Set();
    const values = await this.redis.mget(botIds.map((id) => ONLINE_KEY_PREFIX + id));
    return new Set(botIds.filter((_, i) => values[i] !== null));
  }

  async scheduleOfflineForfeit(botId: string, at: number): Promise<void> {
    // 既にある予約は延ばさない（NX）
    await this.redis.zadd(FORFEIT_ZSET_KEY, "NX", at, botId);
  }

  async clearOfflineForfeit(botId: string): Promise<void> {
    await this.redis.zrem(FORFEIT_ZSET_KEY, botId);
  }

  async claimDueOfflineForfeits(now: number): Promise<string[]> {
    const due = (await this.redis.eval(CLAIM_DUE_SCRIPT, 1, FORFEIT_ZSET_KEY, now)) as
      | string[]
      | null;
    return due ?? [];
  }
}
