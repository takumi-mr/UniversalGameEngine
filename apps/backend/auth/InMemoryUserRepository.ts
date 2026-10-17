// apps/backend/auth/InMemoryUserRepository.ts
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

/**
 * 単体テスト・IN_MEMORY_STORE 用のインメモリ実装。
 * MongoUserRepository と同じ契約（ユーザー名の大文字小文字を無視した一意性）で動く。
 */
export class InMemoryUserRepository implements IUserRepository {
  /** usernameLower → レコード */
  private readonly byUsername = new Map<string, UserRecord>();

  async createUser(user: NewUser): Promise<UserRecord | null> {
    const usernameLower = user.username.toLowerCase();
    if (this.byUsername.has(usernameLower)) return null;
    const record: UserRecord = {
      id: randomUUID(),
      username: user.username,
      usernameLower,
      passwordHash: user.passwordHash,
      identities: user.identities ? [...user.identities] : [],
      createdAt: new Date().toISOString(),
    };
    this.byUsername.set(usernameLower, record);
    return structuredClone(record);
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const record = this.byUsername.get(username.toLowerCase());
    return record ? structuredClone(record) : null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    for (const record of this.byUsername.values()) {
      if (record.id === id) return structuredClone(record);
    }
    return null;
  }

  async findByIdentity(provider: AuthProvider, subject: string): Promise<UserRecord | null> {
    for (const record of this.byUsername.values()) {
      if (record.identities.some((i) => i.provider === provider && i.subject === subject)) {
        return structuredClone(record);
      }
    }
    return null;
  }

  async setPasswordHash(username: string, passwordHash: string): Promise<boolean> {
    const record = this.byUsername.get(username.toLowerCase());
    if (!record) return false;
    record.passwordHash = passwordHash;
    return true;
  }

  async linkIdentity(userId: string, identity: UserIdentity): Promise<boolean> {
    for (const record of this.byUsername.values()) {
      if (record.id === userId) {
        record.identities.push({ ...identity });
        return true;
      }
    }
    return false;
  }

  async getRatings(username: string): Promise<Record<string, UserGameRating>> {
    const record = this.byUsername.get(username.toLowerCase());
    return record?.ratings ? structuredClone(record.ratings) : {};
  }

  async updateRating(
    username: string,
    gameType: string,
    change: { newRating: number; outcome: "win" | "loss" | "draw"; newRatingDeviation?: number },
  ): Promise<UserGameRating | null> {
    const record = this.byUsername.get(username.toLowerCase());
    if (!record) return null;

    if (!record.ratings) {
      record.ratings = {};
    }

    const current = record.ratings[gameType] ?? {
      rating: 1500,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      lastUpdated: new Date().toISOString(),
    };

    const rd = change.newRatingDeviation ?? current.ratingDeviation;

    const updated: UserGameRating = {
      rating: change.newRating,
      gamesPlayed: current.gamesPlayed + 1,
      wins: current.wins + (change.outcome === "win" ? 1 : 0),
      losses: current.losses + (change.outcome === "loss" ? 1 : 0),
      draws: current.draws + (change.outcome === "draw" ? 1 : 0),
      lastUpdated: new Date().toISOString(),
      ...(rd !== undefined ? { ratingDeviation: rd } : {}),
    };

    record.ratings[gameType] = updated;
    return structuredClone(updated);
  }

  async getLeaderboard(gameType: string, limit = 20): Promise<LeaderboardEntry[]> {
    const entries: LeaderboardEntry[] = [];
    for (const record of this.byUsername.values()) {
      const r = record.ratings?.[gameType];
      if (r) {
        entries.push({
          username: record.username,
          rating: r.rating,
          gamesPlayed: r.gamesPlayed,
          wins: r.wins,
          losses: r.losses,
          draws: r.draws,
          ratingDeviation: r.ratingDeviation,
        });
      }
    }
    entries.sort((a, b) => b.rating - a.rating);
    return entries.slice(0, limit);
  }

  async setAdmin(username: string, grant: AdminGrant | null): Promise<UserRecord | null> {
    const record = this.byUsername.get(username.toLowerCase());
    if (!record) return null;
    if (grant) record.admin = { ...grant };
    else delete record.admin;
    return structuredClone(record);
  }

  async listAdmins(): Promise<UserRecord[]> {
    return [...this.byUsername.values()]
      .filter((record) => record.admin)
      .sort((a, b) => a.admin!.grantedAt.localeCompare(b.admin!.grantedAt))
      .map((record) => structuredClone(record));
  }

  /** テスト用: 全ユーザーを消す */
  clear(): void {
    this.byUsername.clear();
  }
}
