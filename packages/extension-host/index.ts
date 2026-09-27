// packages/extension-host/index.ts
//
// インストール済みの拡張機能をホストのレジストリへ登録し、登録済みのレジストリを渡す窓口。
// バックエンド・フロント・AI ワーカー・テストは gameRegistry / aiTensorRegistry をここから import する
// （import した時点で登録が済んでいる。@engine/shared/GameRegistry を直接 import すると登録前の空のことがある）。
import { gameRegistry } from "@engine/shared/GameRegistry";
import { aiTensorRegistry } from "@engine/shared/ai/AITensorAdapterRegistry";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { installedExtensions } from "@engine/extension-host/installed";

let registered = false;

/** 拡張機能を 1 つ登録する（ゲームレジストリ + テンソルアダプタ） */
export function registerExtension(extension: AnyGameExtension): void {
  gameRegistry.register(extension);
  if (extension.tensorAdapter) {
    aiTensorRegistry.register(extension.type, extension.tensorAdapter);
  }
}

/** インストール済みの拡張機能をすべて登録する。2 回目以降は何もしない */
export function registerInstalledExtensions(): void {
  if (registered) return;
  registered = true;
  for (const extension of installedExtensions) registerExtension(extension);
}

// import するだけで登録されるようにしておく
registerInstalledExtensions();

export { gameRegistry, aiTensorRegistry, installedExtensions };
