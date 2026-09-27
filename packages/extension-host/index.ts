// packages/extension-host/index.ts
//
// 拡張機能をホストのレジストリへ登録し、登録済みのレジストリを渡す窓口。
// バックエンド・フロント・AI ワーカー・テストは gameRegistry / aiTensorRegistry をここから import する
// （import した時点で組み込みの拡張機能の登録が済んでいる。@engine/shared/GameRegistry を直接 import すると登録前の空のことがある）。
//
// 拡張機能は 2 通りで入る:
// - 組み込み: installed.ts の静的な一覧（ワークスペースの extensions/*）。import した時点で登録する
// - バンドル: ビルド済みの拡張機能（bundle.ts の loadExtensionBundle で読み、registerExtensions で登録）。
//   ホストが起動時などに後から足すので、一覧を使う側は listExtensions / onExtensionRegistered で追従する
import { gameRegistry } from "@engine/shared/GameRegistry";
import { aiTensorRegistry } from "@engine/shared/ai/AITensorAdapterRegistry";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { installedExtensions } from "@engine/extension-host/installed";

const registeredExtensions: AnyGameExtension[] = [];
const listeners = new Set<(extension: AnyGameExtension) => void>();
let builtinsRegistered = false;

/** 拡張機能を 1 つ登録する（ゲームレジストリ + テンソルアダプタ）。同じ type の二重登録は例外 */
export function registerExtension(extension: AnyGameExtension): void {
  gameRegistry.register(extension);
  if (extension.tensorAdapter) {
    aiTensorRegistry.register(extension.type, extension.tensorAdapter);
  }
  registeredExtensions.push(extension);
  for (const listener of listeners) listener(extension);
}

/**
 * 複数の拡張機能（1 つのバンドルに入っているゲーム）をまとめて登録する。
 * 1 つでも type が登録済み・重複していれば、どれも登録せずに例外
 */
export function registerExtensions(extensions: readonly AnyGameExtension[]): void {
  const seen = new Set<string>();
  for (const ext of extensions) {
    if (seen.has(ext.type) || gameRegistry.getDefinition(ext.type)) {
      throw new Error(`[extension-host] Game type "${ext.type}" is already registered`);
    }
    seen.add(ext.type);
  }
  for (const ext of extensions) registerExtension(ext);
}

/** 組み込みの拡張機能をすべて登録する。2 回目以降は何もしない */
export function registerInstalledExtensions(): void {
  if (builtinsRegistered) return;
  builtinsRegistered = true;
  for (const extension of installedExtensions) registerExtension(extension);
}

/** 登録済みの全拡張機能（組み込み + 後から読み込んだバンドル。登録順） */
export function listExtensions(): readonly AnyGameExtension[] {
  return registeredExtensions;
}

/** 拡張機能が登録されたときに呼ばれる。戻り値で解除する */
export function onExtensionRegistered(listener: (extension: AnyGameExtension) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// import するだけで組み込みの拡張機能が登録されるようにしておく
registerInstalledExtensions();

export { gameRegistry, aiTensorRegistry, installedExtensions };
