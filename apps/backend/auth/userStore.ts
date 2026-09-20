// apps/backend/auth/userStore.ts
import { MONGO_URL, useInMemoryStore } from "@engine/backend/config";
import { InMemoryUserRepository } from "@engine/backend/auth/InMemoryUserRepository";
import { MongoUserRepository } from "@engine/backend/auth/MongoUserRepository";
import type { IUserRepository } from "@engine/backend/auth/types";

// ゲームのリポジトリ（store/sessionStore.ts の repo）と同じ基準で実装を切り替える
function createUserRepository(): IUserRepository {
  if (useInMemoryStore()) return new InMemoryUserRepository();
  return new MongoUserRepository(MONGO_URL);
}

export const userRepo: IUserRepository = createUserRepository();
