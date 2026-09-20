// apps/backend/auth/InMemoryUserRepository.ts
import { randomUUID } from "crypto";
import type {
  AuthProvider,
  IUserRepository,
  NewUser,
  UserIdentity,
  UserRecord,
} from "@engine/backend/auth/types";

/**
 * 単体テスト・RL_MODE 用のインメモリ実装。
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

  async linkIdentity(userId: string, identity: UserIdentity): Promise<boolean> {
    for (const record of this.byUsername.values()) {
      if (record.id === userId) {
        record.identities.push({ ...identity });
        return true;
      }
    }
    return false;
  }

  /** テスト用: 全ユーザーを消す */
  clear(): void {
    this.byUsername.clear();
  }
}
