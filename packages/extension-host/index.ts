// packages/extension-host/index.ts
//
// 拡張機能をホストのレジストリへ登録し、登録済みのレジストリを渡す窓口。
// バックエンド・フロント・AI ワーカー・テストは gameRegistry / aiTensorRegistry をここから import する
// （import した時点で組み込みの拡張機能の登録が済んでいる。@engine/shared/GameRegistry を直接 import すると登録前の空のことがある）。
//
// 拡張機能は 2 通りで入る:
// - 組み込み: installed.ts の静的な一覧（ワークスペースの extensions/*）。import した時点で登録する
// - バンドル: ビルド済みの拡張機能（bundle.ts の loadExtensionBundle で読み、registerExtensions で登録）。
//   ホストが起動時などに後から足すので、一覧を使う側は listCurrentExtensions / onExtensionRegistered で追従する。
//   同じゲームの複数のバージョン（拡張機能の更新）を持てて、現行でない版は作成済みの部屋・リプレイのために残す
import { gameRegistry } from "@engine/shared/GameRegistry";
import { aiTensorRegistry } from "@engine/shared/ai/AITensorAdapterRegistry";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { installedExtensions } from "@engine/extension-host/installed";

const registeredExtensions: AnyGameExtension[] = [];
const listeners = new Set<(extension: AnyGameExtension) => void>();
let builtinsRegistered = false;

export interface RegisterExtensionsOptions {
  /**
   * 同じ type の別のバージョンが登録済みでも受け付ける（同じ拡張機能の更新。別の拡張機能の type でないことは呼び出し側が確かめる）。
   * 同じ type・同じルールのバージョンは置き換える
   */
  allowVersions?: boolean;
  /** 登録したものを各ゲームの現行にする（既定 true） */
  makeCurrent?: boolean;
}

const notify = (extension: AnyGameExtension) => {
  for (const listener of listeners) listener(extension);
};

/** 現行の定義になったゲームのテンソルアダプタを、そのゲームの（type ごとの）アダプタにする */
const adoptTensorAdapter = (extension: AnyGameExtension) => {
  if (extension.tensorAdapter) aiTensorRegistry.register(extension.type, extension.tensorAdapter);
};

/** 拡張機能を 1 つ登録する（ゲームレジストリ + テンソルアダプタ）。同じ type の二重登録は（allowVersions なしなら）例外 */
export function registerExtension(
  extension: AnyGameExtension,
  options: RegisterExtensionsOptions = {},
): void {
  gameRegistry.register(extension, options);
  // 同じ type・同じバージョンを置き換えたら、古い方を一覧から外す
  const replaced = registeredExtensions.findIndex(
    (e) => e.type === extension.type && e.version === extension.version,
  );
  if (replaced >= 0) registeredExtensions.splice(replaced, 1);
  registeredExtensions.push(extension);
  if (isCurrentExtension(extension)) adoptTensorAdapter(extension);
  notify(extension);
}

/**
 * 複数の拡張機能（1 つのバンドルに入っているゲーム）をまとめて登録する。
 * 1 つでも type が重なれば（allowVersions なしなら登録済みの type、ありでもバンドル内の重複）、どれも登録せずに例外
 */
export function registerExtensions(
  extensions: readonly AnyGameExtension[],
  options: RegisterExtensionsOptions = {},
): void {
  const seen = new Set<string>();
  for (const ext of extensions) {
    if (seen.has(ext.type) || (!options.allowVersions && gameRegistry.getDefinition(ext.type))) {
      throw new Error(`[extension-host] Game type "${ext.type}" is already registered`);
    }
    seen.add(ext.type);
  }
  for (const ext of extensions) registerExtension(ext, options);
}

/**
 * 拡張機能（のゲーム）を各ゲームの現行にする（拡張機能の版の切り替え）。
 * 同じルールのバージョンを別の版の定義が置き換えていたら、渡された定義で登録し直す（画面だけの更新を戻すとき）
 */
export function setCurrentExtensions(extensions: readonly AnyGameExtension[]): void {
  for (const ext of extensions) {
    if (isCurrentExtension(ext)) continue;
    if ((gameRegistry.getDefinitionVersion(ext.type, ext.version) as unknown) !== ext) {
      registerExtension(ext, { allowVersions: true, makeCurrent: true });
      continue;
    }
    gameRegistry.setCurrentVersion(ext.type, ext.version);
    adoptTensorAdapter(ext);
    notify(ext);
  }
}

/**
 * 拡張機能（1 つのバンドルのゲーム）の登録を外す（拡張機能の版を止めたとき）。その定義が現行だったゲームは、
 * 残りの版のうち最新が現行になる（無ければゲームごと外れる）。テンソルアダプタも現行に合わせる
 */
export function unregisterExtensions(extensions: readonly AnyGameExtension[]): void {
  for (const ext of extensions) {
    if ((gameRegistry.getDefinitionVersion(ext.type, ext.version) as unknown) !== ext) continue;
    gameRegistry.unregister(ext.type, ext.version);
    const index = registeredExtensions.indexOf(ext);
    if (index >= 0) registeredExtensions.splice(index, 1);
    const current = gameRegistry.getDefinition(ext.type) as AnyGameExtension | undefined;
    if (current?.tensorAdapter) adoptTensorAdapter(current);
    else aiTensorRegistry.unregister(ext.type);
    if (current) notify(current);
  }
}

/** そのゲームの現行の定義か */
export function isCurrentExtension(extension: AnyGameExtension): boolean {
  return (gameRegistry.getDefinition(extension.type) as unknown) === extension;
}

/** 組み込みの拡張機能をすべて登録する。2 回目以降は何もしない */
export function registerInstalledExtensions(): void {
  if (builtinsRegistered) return;
  builtinsRegistered = true;
  for (const extension of installedExtensions) registerExtension(extension);
}

/** 登録済みの全拡張機能（組み込み + 後から読み込んだバンドル。現行でない版も含む。登録順） */
export function listExtensions(): readonly AnyGameExtension[] {
  return registeredExtensions;
}

/** 各ゲームの現行の拡張機能（ゲーム一覧・文言に使う） */
export function listCurrentExtensions(): AnyGameExtension[] {
  return registeredExtensions.filter(isCurrentExtension);
}

/**
 * 拡張機能が登録されたとき・現行が切り替わったときに呼ばれる（現行かは isCurrentExtension で分かる）。戻り値で解除する
 */
export function onExtensionRegistered(listener: (extension: AnyGameExtension) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// import するだけで組み込みの拡張機能が登録されるようにしておく
registerInstalledExtensions();

export { gameRegistry, aiTensorRegistry, installedExtensions };
