// apps/backend/bots/InMemoryBotRepository.ts
import { randomUUID } from "crypto";
import type { BotPatch, BotRecord, IBotRepository, NewBot } from "@engine/backend/bots/types";

/** 単体テスト・IN_MEMORY_STORE 用。HybridBotRepository と同じ契約（オンライン印の TTL・予約の回収）で動く */
export class InMemoryBotRepository implements IBotRepository {
  private readonly bots = new Map<string, BotRecord>();
  /** botId → オンライン印の期限（epoch ms） */
  private readonly online = new Map<string, number>();
  /** botId → 離席予定時刻（epoch ms） */
  private readonly forfeits = new Map<string, number>();

  async createBot(bot: NewBot): Promise<BotRecord> {
    const record: BotRecord = {
      id: randomUUID(),
      ownerUserId: bot.ownerUserId,
      name: bot.name,
      gameTypes: [...bot.gameTypes],
      visibility: bot.visibility,
      tokenHash: bot.tokenHash,
      createdAt: new Date().toISOString(),
    };
    this.bots.set(record.id, record);
    return structuredClone(record);
  }

  async findById(id: string): Promise<BotRecord | null> {
    const bot = this.bots.get(id);
    return bot ? structuredClone(bot) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<BotRecord | null> {
    for (const bot of this.bots.values()) {
      if (bot.tokenHash === tokenHash) return structuredClone(bot);
    }
    return null;
  }

  async listByOwner(ownerUserId: string): Promise<BotRecord[]> {
    return [...this.bots.values()]
      .filter((b) => b.ownerUserId === ownerUserId)
      .map((b) => structuredClone(b));
  }

  async listPublic(gameType?: string): Promise<BotRecord[]> {
    return [...this.bots.values()]
      .filter((b) => b.visibility === "public" && (!gameType || b.gameTypes.includes(gameType)))
      .map((b) => structuredClone(b));
  }

  async updateBot(id: string, patch: BotPatch): Promise<BotRecord | null> {
    const bot = this.bots.get(id);
    if (!bot) return null;
    if (patch.name !== undefined) bot.name = patch.name;
    if (patch.gameTypes !== undefined) bot.gameTypes = [...patch.gameTypes];
    if (patch.visibility !== undefined) bot.visibility = patch.visibility;
    if (patch.tokenHash !== undefined) bot.tokenHash = patch.tokenHash;
    return structuredClone(bot);
  }

  async deleteBot(id: string): Promise<boolean> {
    this.online.delete(id);
    this.forfeits.delete(id);
    return this.bots.delete(id);
  }

  async touchOnline(botId: string, ttlMs: number): Promise<void> {
    this.online.set(botId, Date.now() + ttlMs);
  }

  async setOffline(botId: string): Promise<void> {
    this.online.delete(botId);
  }

  async filterOnline(botIds: string[]): Promise<Set<string>> {
    const now = Date.now();
    const result = new Set<string>();
    for (const id of botIds) {
      const until = this.online.get(id);
      if (until !== undefined && until > now) result.add(id);
    }
    return result;
  }

  async scheduleOfflineForfeit(botId: string, at: number): Promise<void> {
    // 既にある予約は延ばさない（NX。Redis 実装と同じ）
    if (!this.forfeits.has(botId)) this.forfeits.set(botId, at);
  }

  async clearOfflineForfeit(botId: string): Promise<void> {
    this.forfeits.delete(botId);
  }

  async claimDueOfflineForfeits(now: number): Promise<string[]> {
    const due: string[] = [];
    for (const [botId, at] of this.forfeits) {
      if (at <= now) due.push(botId);
    }
    for (const botId of due) this.forfeits.delete(botId);
    return due;
  }

  /** テスト用 */
  clear(): void {
    this.bots.clear();
    this.online.clear();
    this.forfeits.clear();
  }
}
