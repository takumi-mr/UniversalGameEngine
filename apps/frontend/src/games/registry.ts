import { shallowRef } from "vue";
import {
  gameRegistry,
  listCurrentExtensions,
  listExtensions,
  onExtensionRegistered,
} from "@engine/extension-host";
import {
  getExtensionUI,
  type AnyGameBoard,
  type GameCategory,
  type GameImage,
  type GameUIDefinition,
} from "@engine/sdk/ui";
import { applyCreateOptionsSchema, visibleCreateOptions } from "@engine/sdk";
import type { CreateOptionEntry } from "@/games/createOptions";

// 登録済みの拡張機能（組み込み + サーバーから読み込んだバンドル）の画面定義を集める。ゲーム追加時にこのファイルを触る必要はない。
// ルール（GameDefinition）と同じ拡張機能から取るので、画面だけ・ルールだけのずれは起きない。
// バンドルは起動後に登録されることがあるので、一覧は登録のたびに作り直し、Vue の computed から読めば追従する。
// 同じゲームの複数の版（拡張機能の更新）を持てる。一覧・既定は現行の版、作成済みの部屋・リプレイは rulesVersion でその版を引く。

/** ゲーム選択画面・ルーム画面が使う一覧エントリ（GameDefinition のメタ情報 + 画面定義の合成） */
export interface GameCatalogEntry {
  type: string;
  name: string;
  description: string;
  emoji: string;
  /** アイコン画像（ui.icon）。無ければ emoji を出す */
  icon?: GameImage;
  /** ゲーム選択画面のカードの背景画像（ui.background） */
  background?: GameImage;
  minPlayers: number;
  maxPlayers: number;
  rules?: string;
  category: GameCategory;
  /** 乱数を使うか（false ならクライアントシードの入力欄を出さない）。ルールセットの usesRng から */
  usesRng: boolean;
  /** ルールのバージョン（GameDefinition.version） */
  version: string;
  /** 部屋作成画面に出すルールの設定（GameDefinition.createOptions のうち入力欄を持つもの。書いた順） */
  createOptions: readonly CreateOptionEntry[];
}

interface Snapshot {
  /** type → 現行の版のフロント定義。ui を持たない（ルールだけの）拡張機能は含まない */
  ui: Readonly<Record<string, GameUIDefinition>>;
  catalog: readonly GameCatalogEntry[];
}

function buildSnapshot(): Snapshot {
  const ui: Record<string, GameUIDefinition> = Object.fromEntries(
    listCurrentExtensions().flatMap((ext) => {
      const def = getExtensionUI(ext);
      return def ? [[def.type, def] as const] : [];
    }),
  );
  const catalog = Object.values(ui).flatMap((u): GameCatalogEntry[] => {
    const def = gameRegistry.getDefinition(u.type);
    if (!def) return [];
    return [
      {
        type: def.type,
        name: def.name,
        description: def.description,
        emoji: def.emoji,
        icon: u.icon,
        background: u.background,
        minPlayers: def.minPlayers,
        maxPlayers: def.maxPlayers,
        rules: def.rules,
        category: u.category,
        usesRng: def.ruleset.usesRng !== false,
        version: def.version,
        createOptions: visibleCreateOptions(def.createOptions),
      },
    ];
  });
  return { ui, catalog };
}

// 拡張機能が登録されるたびに作り直す（読む側は .value を通すので Vue の依存として追跡される）
const snapshot = shallowRef<Snapshot>(buildSnapshot());
onExtensionRegistered(() => {
  snapshot.value = buildSnapshot();
});

// 無効にされた拡張機能のゲーム（読み込んだコードは取り除けないので、一覧から隠すだけ。既存の部屋は開ける）
const hiddenTypes = shallowRef<ReadonlySet<string>>(new Set());

/** ゲーム一覧から隠すゲームを置き換える（remoteExtensions がサーバーの一覧に合わせて呼ぶ） */
export function setHiddenGameTypes(types: Iterable<string>): void {
  hiddenTypes.value = new Set(types);
}

/** type → フロント定義。ui を持たない（ルールだけの）拡張機能は含まない */
export function listGameUIs(): Readonly<Record<string, GameUIDefinition>> {
  return snapshot.value.ui;
}

/**
 * ゲームの画面定義。rulesVersion を渡すと、その版を動かせる定義（作成済みの部屋・リプレイ用）、無ければ現行の版
 */
export function getGameUI(type: string, rulesVersion?: string): GameUIDefinition | undefined {
  // snapshot を読んで、登録・現行の切り替えに追従させる
  const current = snapshot.value.ui[type];
  if (rulesVersion === undefined) return current;
  const def = gameRegistry.resolveDefinition(type, rulesVersion);
  const ext = listExtensions().find((e) => (e as unknown) === def);
  return ext ? getExtensionUI(ext) : undefined;
}

/** 画面定義を持つゲームの一覧（ゲーム選択画面）。無効にされた拡張機能のゲームは含まない */
export function getGameCatalog(): readonly GameCatalogEntry[] {
  const hidden = hiddenTypes.value;
  const catalog = snapshot.value.catalog;
  return hidden.size === 0 ? catalog : catalog.filter((g) => !hidden.has(g.type));
}

/** ゲームのメタ情報（隠したゲームも引ける。既存の部屋・リプレイを開くため） */
export function getGameCatalogEntry(type: string): GameCatalogEntry | undefined {
  return snapshot.value.catalog.find((g) => g.type === type);
}

// 盤面の読み込みは type ごとに 1 回だけにする（同じ盤面を対局・リプレイで使い回す）
const boardCache = new Map<GameUIDefinition["board"], Promise<AnyGameBoard>>();

/** 盤面を持つか（持たなければ Raw State 表示にフォールバック）。版ごとには見ない（版の読み込みは loadGameBoard） */
export function hasGameBoard(type: string): boolean {
  return !!getGameUI(type)?.board;
}

/** リプレイ画面でも盤面を使うか（replay: false のゲームは JSON 表示） */
export function hasReplayBoard(type: string): boolean {
  const ui = getGameUI(type);
  return !!ui?.board && ui.replay !== false;
}

/**
 * 盤面を読み込む。rulesVersion を渡すとその版の盤面（作成済みの部屋・リプレイ用）。盤面を持たないゲームは null。
 * キャッシュは画面定義ごと（同じ版の画面を置き換えた更新にも追従する）
 */
export function loadGameBoard(type: string, rulesVersion?: string): Promise<AnyGameBoard> | null {
  const ui = getGameUI(type, rulesVersion) ?? getGameUI(type);
  const loader = ui?.board;
  if (!loader) return null;
  let board = boardCache.get(loader);
  if (!board) {
    board = loader().then((m) => m.default);
    // 読み込みに失敗したら次に開いたときに読み直せるようにする
    board.catch(() => boardCache.delete(loader));
    boardCache.set(loader, board);
  }
  return board;
}

/**
 * 部屋を作る直前にクライアントで用意する作成時 options（数独の問題生成など）。
 * 拡張機能の ui.prepareCreateOptions が無ければ空
 * @param options 部屋作成画面で選んだルールの設定
 */
export async function prepareCreateOptions(
  type: string,
  options: Readonly<Record<string, unknown>> = {},
): Promise<Record<string, unknown>> {
  return (await getGameUI(type)?.prepareCreateOptions?.(options)) ?? {};
}

/**
 * 部屋作成画面で入れたルールの設定のうち、サーバーが受け付けないもの（範囲外・キーをまたぐ制約に反する）のキー。
 * サーバーの検疫（sanitizeCreateOptions）と同じ判定なので、送る前に知らせられる。値が undefined のキーは見ない
 */
export function invalidCreateOptionKeys(type: string, values: Record<string, unknown>): string[] {
  const def = gameRegistry.getDefinition(type);
  if (!def?.createOptions) return [];
  const raw = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
  return applyCreateOptionsSchema(def.createOptions, raw, def.refineCreateOptions).dropped;
}
