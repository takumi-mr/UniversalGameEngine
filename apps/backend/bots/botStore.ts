// apps/backend/bots/botStore.ts
import { MONGO_URL, REDIS_URL, useInMemoryStore } from "@engine/backend/config";
import { InMemoryBotRepository } from "@engine/backend/bots/InMemoryBotRepository";
import { HybridBotRepository } from "@engine/backend/bots/HybridBotRepository";
import type { IBotRepository } from "@engine/backend/bots/types";

// ゲーム / ユーザーのリポジトリと同じ基準で実装を切り替える
function createBotRepository(): IBotRepository {
  if (useInMemoryStore()) return new InMemoryBotRepository();
  return new HybridBotRepository(REDIS_URL, MONGO_URL);
}

export const botRepo: IBotRepository = createBotRepository();
