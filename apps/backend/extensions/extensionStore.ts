// apps/backend/extensions/extensionStore.ts
import { MONGO_URL, useInMemoryStore } from "@engine/backend/config";
import { InMemoryExtensionRepository } from "@engine/backend/extensions/InMemoryExtensionRepository";
import { MongoExtensionRepository } from "@engine/backend/extensions/MongoExtensionRepository";
import type { IExtensionRepository } from "@engine/backend/extensions/types";

// ゲーム / ユーザーのリポジトリと同じ基準で実装を切り替える
function createExtensionRepository(): IExtensionRepository {
  if (useInMemoryStore()) return new InMemoryExtensionRepository();
  return new MongoExtensionRepository(MONGO_URL);
}

export const extensionRepo: IExtensionRepository = createExtensionRepository();
