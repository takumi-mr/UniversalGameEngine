// apps/backend/extensions/extensionStore.ts
import { EXTENSIONS_STORE_DIR, MONGO_URL, useInMemoryStore } from "@engine/backend/config";
import { FileExtensionRepository } from "@engine/backend/extensions/FileExtensionRepository";
import { InMemoryExtensionRepository } from "@engine/backend/extensions/InMemoryExtensionRepository";
import { MongoExtensionRepository } from "@engine/backend/extensions/MongoExtensionRepository";
import type { IExtensionRepository } from "@engine/backend/extensions/types";

// ゲーム / ユーザーのリポジトリと同じ基準で実装を切り替える。EXTENSIONS_STORE_DIR があればファイルに残す
// （デスクトップ版のオフラインモード）
function createExtensionRepository(): IExtensionRepository {
  if (EXTENSIONS_STORE_DIR) return new FileExtensionRepository(EXTENSIONS_STORE_DIR);
  if (useInMemoryStore()) return new InMemoryExtensionRepository();
  return new MongoExtensionRepository(MONGO_URL);
}

export const extensionRepo: IExtensionRepository = createExtensionRepository();
