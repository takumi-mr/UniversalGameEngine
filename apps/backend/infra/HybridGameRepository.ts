// apps/backend/infra/HybridGameRepository.ts
import { MongoClient, Db, type Document, type UpdateFilter } from "mongodb";
import Redis from "ioredis";
import { randomUUID } from "crypto";
import type {
  IGameRepository,
  SessionRecord,
  GameRecordChunk,
  StoredGameRecord,
} from "@engine/shared/stores/repository";
import type { GameRecord, BaseGameState, BaseGameAction } from "@engine/sdk";

// Redis のキー設計
//   game:session:{gameId}  セッション本体（SessionRecord の JSON、TTL 24h。非同期対局は持ち時間 + 7 日）
//   game:sessions          gameId → type の HASH（ルーム一覧用インデックス）
//   game:lock:{gameId}     アクション処理の排他ロック（SET NX PX）
//   game:cleanup           空室クリーンアップ予約の ZSET（score = 実行予定時刻 epoch ms）
const SESSION_TTL_SEC = 86400;
/** 非同期対局の TTL に足す余裕（相手待ち・終局後の部屋を残す間も消えないように） */
const ASYNC_SESSION_MARGIN_SEC = 7 * 86400;

/**
 * セッション本体の TTL（秒）。非同期対局（1 手 N 日）は 1 手の間に 24h を超えて保存されないことがあるので、
 * 持ち時間 + 余裕にする（手を指すたびに保存し直すので延びる）
 */
export function sessionTtlSec(record: Pick<SessionRecord<BaseGameState>, "state">): number {
  const clock = record.state.turnClock;
  if (!clock?.async) return SESSION_TTL_SEC;
  return Math.max(SESSION_TTL_SEC, Math.ceil(clock.limitMs / 1000) + ASYNC_SESSION_MARGIN_SEC);
}
const SESSIONS_INDEX_KEY = "game:sessions";
const CLEANUP_ZSET_KEY = "game:cleanup";
const DEADLINE_ZSET_KEY = "game:deadline";
const LOCK_TTL_MS = 5000;
const LOCK_WAIT_MS = 5000;

// ロックの解放は「自分が取ったロックのときだけ削除」する（TTL 切れ後に他人のロックを消さないため）
const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

// 期限切れの予約を取り出して同時に削除する（複数インスタンスが同じ gameId を拾わないよう原子的に行う）
const CLAIM_CLEANUPS_SCRIPT = `
local due = redis.call("zrangebyscore", KEYS[1], "-inf", ARGV[1], "LIMIT", 0, 100)
for _, id in ipairs(due) do
  redis.call("zrem", KEYS[1], id)
end
return due`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 保存するドキュメントの型を定義
interface GameDocument<T> extends Document {
  _id: string;
  state: T;
  type?: string;
  finishedAt?: Date;
}

interface ReplayDocument<TState extends BaseGameState> extends Document {
  _id: string;
  record: StoredGameRecord<TState, BaseGameAction>;
  /** record.actions がどの version まで記録済みか（appendGameRecord の重複排除用） */
  persistedVersion?: number;
  createdAt: Date;
}

export class HybridGameRepository<TState extends BaseGameState> implements IGameRepository<TState> {
  private redis: Redis;
  private mongoDb: Db;
  private mongoClient: MongoClient;

  constructor(redisUrl: string, mongoUrl: string) {
    this.redis = new Redis(redisUrl);
    this.mongoClient = new MongoClient(mongoUrl);
    this.mongoDb = this.mongoClient.db("game_platform");
  }

  private get collection() {
    return this.mongoDb.collection<GameDocument<TState>>("games_archive");
  }

  private get replayCollection() {
    return this.mongoDb.collection<ReplayDocument<TState>>("game_replays");
  }

  async save(gameId: string, state: TState, isFinished = false): Promise<void> {
    const serialized = JSON.stringify(state);

    // 1. Redisに保存（高速アクセス用）
    // 対戦中はRedisがマスター。TTL（有効期限）を24時間に設定
    await this.redis.set(`game:${gameId}`, serialized, "EX", 86400);

    // 2. 対局が終了している、または定期的にMongoDBへ保存（永続化）
    if (isFinished) {
      // this.collection を使うことで _id: string が許容される
      await this.collection.updateOne(
        { _id: gameId },
        { $set: { state, finishedAt: new Date() } },
        { upsert: true },
      );
    }
  }

  async load(gameId: string): Promise<TState | null> {
    // まずはRedisをチェック
    const cached = await this.redis.get(`game:${gameId}`);
    if (cached) return JSON.parse(cached);

    // RedisになければMongoDB（アーカイブ）から探す
    const archived = await this.collection.findOne({ _id: gameId });
    return archived ? (archived.state as TState) : null;
  }

  async delete(gameId: string): Promise<void> {
    await this.redis.del(`game:${gameId}`);
    await this.collection.deleteOne({ _id: gameId });
  }

  /**
   * セッション（type + state + bots）を保存する（ステートレス復元用）。
   * Redis: game:session:{gameId} に SessionRecord を保存し、一覧用の HASH にも登録する。
   */
  async saveSession(
    gameId: string,
    record: SessionRecord<TState>,
    isFinished = false,
  ): Promise<void> {
    const payload = JSON.stringify(record);
    await this.redis
      .multi()
      .set(`game:session:${gameId}`, payload, "EX", sessionTtlSec(record))
      .hset(SESSIONS_INDEX_KEY, gameId, record.type)
      .exec();

    if (isFinished) {
      await this.collection.updateOne(
        { _id: gameId },
        {
          $set: {
            state: record.state,
            type: record.type,
            finishedAt: new Date(),
          } as UpdateFilter<GameDocument<TState>>,
        },
        { upsert: true },
      );
    }
  }

  /**
   * saveSession で保存したセッションを復元する。
   * Redis → MongoDB の順で検索する。
   */
  async loadSession(gameId: string): Promise<SessionRecord<TState> | null> {
    const cached = await this.redis.get(`game:session:${gameId}`);
    if (cached) return JSON.parse(cached) as SessionRecord<TState>;

    // Redis になければ MongoDB のアーカイブから探す（終局済みのものだけがある）
    const archived = await this.collection.findOne({ _id: gameId });
    if (!archived) return null;

    return {
      type: archived.type ?? "",
      state: archived.state,
    };
  }

  async deleteSession(gameId: string): Promise<void> {
    await this.redis
      .multi()
      .del(`game:session:${gameId}`)
      .hdel(SESSIONS_INDEX_KEY, gameId)
      .zrem(CLEANUP_ZSET_KEY, gameId)
      .zrem(DEADLINE_ZSET_KEY, gameId)
      .exec();
    await this.delete(gameId);
  }

  /**
   * 一覧用インデックスから存在するセッションを返す。
   * TTL 切れなどで本体が消えているエントリはここで検出してインデックスからも外す。
   */
  async listSessions(): Promise<{ gameId: string; type: string }[]> {
    const index = await this.redis.hgetall(SESSIONS_INDEX_KEY);
    const ids = Object.keys(index);
    if (ids.length === 0) return [];

    const pipeline = this.redis.pipeline();
    for (const id of ids) pipeline.exists(`game:session:${id}`);
    const results = (await pipeline.exec()) ?? [];

    const alive: { gameId: string; type: string }[] = [];
    const stale: string[] = [];
    ids.forEach((gameId, i) => {
      if (results[i]?.[1] === 1) alive.push({ gameId, type: index[gameId] ?? "" });
      else stale.push(gameId);
    });
    if (stale.length > 0) await this.redis.hdel(SESSIONS_INDEX_KEY, ...stale);
    return alive;
  }

  /**
   * SET NX PX による分散ロック。取得できるまで短い間隔で再試行し、LOCK_WAIT_MS で諦める。
   * ロック TTL は保持側が落ちたときの保険なので、fn は TTL より十分短く終わること。
   */
  async withSessionLock<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
    const key = `game:lock:${gameId}`;
    const token = randomUUID();
    const deadline = Date.now() + LOCK_WAIT_MS;
    while ((await this.redis.set(key, token, "PX", LOCK_TTL_MS, "NX")) !== "OK") {
      if (Date.now() > deadline) {
        throw new Error(`[Redis] Timed out waiting for session lock of game ${gameId}`);
      }
      await sleep(20 + Math.random() * 30);
    }
    try {
      return await fn();
    } finally {
      await this.redis.eval(RELEASE_LOCK_SCRIPT, 1, key, token);
    }
  }

  async scheduleCleanup(gameId: string, at: number): Promise<void> {
    await this.redis.zadd(CLEANUP_ZSET_KEY, "NX", at, gameId);
  }

  async cancelCleanup(gameId: string): Promise<void> {
    await this.redis.zrem(CLEANUP_ZSET_KEY, gameId);
  }

  async claimDueCleanups(now: number): Promise<string[]> {
    const due = (await this.redis.eval(CLAIM_CLEANUPS_SCRIPT, 1, CLEANUP_ZSET_KEY, now)) as
      | string[]
      | null;
    return due ?? [];
  }

  async scheduleDeadline(gameId: string, at: number): Promise<void> {
    // 上書き（着手のたびに締切は更新される）
    await this.redis.zadd(DEADLINE_ZSET_KEY, at, gameId);
  }

  async cancelDeadline(gameId: string): Promise<void> {
    await this.redis.zrem(DEADLINE_ZSET_KEY, gameId);
  }

  async claimDueDeadlines(now: number): Promise<string[]> {
    const due = (await this.redis.eval(CLAIM_CLEANUPS_SCRIPT, 1, DEADLINE_ZSET_KEY, now)) as
      | string[]
      | null;
    return due ?? [];
  }

  async close(): Promise<void> {
    await this.redis.quit();
    await this.mongoClient.close();
  }

  // --- Game History (Replay) Implementation ---

  async saveGameRecord(gameId: string, record: GameRecord<TState, BaseGameAction>): Promise<void> {
    await this.replayCollection.updateOne(
      { _id: gameId },
      {
        $set: {
          record,
          createdAt: new Date(),
        } as UpdateFilter<ReplayDocument<TState>>,
      },
      { upsert: true },
    );
    console.log(`[Replay] Game record saved for ${gameId}`);
  }

  async loadGameRecord(gameId: string): Promise<StoredGameRecord<TState, BaseGameAction> | null> {
    const doc = await this.replayCollection.findOne({ _id: gameId });
    return doc ? (doc.record as StoredGameRecord<TState, BaseGameAction>) : null;
  }

  /**
   * リプレイ記録に履歴を追記する。記録が無ければ initialState などから作る。
   *
   * ドキュメントの persistedVersion に「どの version まで記録済みか」を持ち、
   * それより前のアクションは捨てる（別インスタンスが Redis の古い履歴から復元して再送しても重複しない）。
   * 更新は persistedVersion を条件にした CAS で行うので、同時に走った追記は片方が失敗する。
   */
  async appendGameRecord(
    gameId: string,
    chunk: GameRecordChunk<TState, BaseGameAction>,
  ): Promise<void> {
    const toVersion = chunk.fromVersion + chunk.actions.length;

    // 1. 器を作る（既にあれば何もしない）。記録済み version を同時に取得する
    const created = await this.replayCollection.findOneAndUpdate(
      { _id: gameId },
      {
        $setOnInsert: {
          record: {
            gameId,
            ...(chunk.gameType !== undefined && { gameType: chunk.gameType }),
            ...(chunk.rulesVersion !== undefined && { rulesVersion: chunk.rulesVersion }),
            ...(chunk.private && { private: true }),
            initialState: chunk.initialState,
            actions: [],
            serverSeedHash: chunk.serverSeedHash,
            clientSeed: chunk.clientSeed,
            stateHashes: chunk.stateHashes.slice(0, 1),
          },
          persistedVersion: chunk.fromVersion,
          createdAt: new Date(),
        } as UpdateFilter<ReplayDocument<TState>>,
      },
      { upsert: true, returnDocument: "after", projection: { persistedVersion: 1 } },
    );
    const persisted = created?.persistedVersion ?? chunk.fromVersion;

    // 2. 記録済みの分を捨てる
    const skip = persisted - chunk.fromVersion;
    if (skip < 0) {
      // 記録に穴が空く（本来は起きない）。以降を失わないよう追記だけは続ける
      console.error(
        `[Replay] Missing actions for ${gameId}: recorded up to v${persisted}, chunk starts at v${chunk.fromVersion}`,
      );
    }
    const actions = chunk.actions.slice(Math.max(skip, 0));
    // stateHashes が各手に対応している（hashInterval = 1）ときだけ追記する。そうでなければ開始時のハッシュだけ持つ
    const aligned = chunk.stateHashes.length === chunk.actions.length + 1;
    const hashes = aligned ? chunk.stateHashes.slice(Math.max(skip, 0) + 1) : [];

    // 3. CAS で追記
    // ドット記法のパスは mongodb の型に乗らないので Document として組み立てる
    const update: Document = {
      $set: {
        persistedVersion: Math.max(persisted, toVersion),
        ...(chunk.finalServerSeed !== undefined && {
          "record.finalServerSeed": chunk.finalServerSeed,
        }),
      },
    };
    if (actions.length > 0) {
      update.$push = {
        "record.actions": { $each: actions },
        ...(hashes.length > 0 && { "record.stateHashes": { $each: hashes } }),
      };
    }
    const result = await this.replayCollection.updateOne(
      { _id: gameId, persistedVersion: persisted },
      update as UpdateFilter<ReplayDocument<TState>>,
    );
    if (result.matchedCount === 0) {
      throw new Error(
        `[Replay] Concurrent update of game record ${gameId} (expected v${persisted})`,
      );
    }
  }
}
