import { defineAsyncComponent, type Component } from "vue";
import { gameRegistry, installedExtensions } from "@engine/extension-host";
import { getExtensionUI, type GameCategory, type GameUIDefinition } from "@engine/sdk/ui";

// インストール済みの拡張機能（extensions/*）の画面定義を集める。ゲーム追加時にこのファイルを触る必要はない。
// ルール（GameDefinition）と同じ拡張機能から取るので、画面だけ・ルールだけのずれは起きない。

/** type → フロント定義。ui を持たない（ルールだけの）拡張機能は含まない */
export const gameUiRegistry: Readonly<Record<string, GameUIDefinition>> = Object.fromEntries(
  installedExtensions.flatMap((ext) => {
    const ui = getExtensionUI(ext);
    return ui ? [[ui.type, ui] as const] : [];
  }),
);

/** ゲーム選択画面・ルーム画面が使う一覧エントリ（GameDefinition のメタ情報 + 画面定義の合成） */
export interface GameCatalogEntry {
  type: string;
  name: string;
  description: string;
  emoji: string;
  minPlayers: number;
  maxPlayers: number;
  rules?: string;
  category: GameCategory;
  /** 乱数を使うか（false ならクライアントシードの入力欄を出さない）。ルールセットの usesRng から */
  usesRng: boolean;
  /** ルールのバージョン（GameDefinition.version） */
  version: string;
}

/** 画面定義を持つゲームの一覧（ゲーム選択画面・ルーム画面） */
export const gameCatalog: readonly GameCatalogEntry[] = Object.values(gameUiRegistry).flatMap(
  (ui) => {
    const def = gameRegistry.getDefinition(ui.type);
    if (!def) return [];
    return [
      {
        type: def.type,
        name: def.name,
        description: def.description,
        emoji: def.emoji,
        minPlayers: def.minPlayers,
        maxPlayers: def.maxPlayers,
        rules: def.rules,
        category: ui.category,
        usesRng: def.ruleset.usesRng !== false,
        version: def.version,
      },
    ];
  },
);

export function getGameCatalogEntry(type: string): GameCatalogEntry | undefined {
  return gameCatalog.find((g) => g.type === type);
}

// defineAsyncComponent は呼ぶたびに別コンポーネントになるので、type ごとにキャッシュする
const componentCache = new Map<string, Component>();

/** 対局画面用の盤面コンポーネント。定義がなければ null（Raw State 表示にフォールバック） */
export function getGameComponent(type: string): Component | null {
  const loader = gameUiRegistry[type]?.component;
  if (!loader) return null;
  let c = componentCache.get(type);
  if (!c) {
    c = defineAsyncComponent(loader);
    componentCache.set(type, c);
  }
  return c;
}

/** リプレイ画面用の盤面コンポーネント。replay: false のゲームは null */
export function getReplayComponent(type: string): Component | null {
  const ui = gameUiRegistry[type];
  if (!ui || ui.replay === false) return null;
  return getGameComponent(type);
}

/**
 * 部屋を作る直前にクライアントで用意する作成時 options（数独の問題生成など）。
 * 拡張機能の ui.prepareCreateOptions が無ければ空
 */
export async function prepareCreateOptions(type: string): Promise<Record<string, unknown>> {
  return (await gameUiRegistry[type]?.prepareCreateOptions?.()) ?? {};
}
