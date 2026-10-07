// apps/backend/gameOptions.ts
//
// 部屋作成時にクライアントから受け取る options の検疫。
// options は UniversalEngine（シード・ハッシュ設定）とルールセットの getInitialState にそのまま渡るので、
// 無検査で通すと作成者が serverSeed を固定して以後の乱数を知る、initialScores / playerIds で
// 点数や席を決める、盤サイズに巨大な値を入れてメモリを食い潰す、といったことができてしまう。
// ここではゲームごとに公開しているキーだけを、型と範囲を確かめて通す（許可リスト方式）。
// ゲームごとのキーは拡張機能の GameDefinition.createOptions（とキーをまたぐ制約の refineCreateOptions）に書く。
import { ENGINE_RESERVED_OPTION_KEYS } from "@engine/shared/UniversalEngine";
import { gameRegistry } from "@engine/extension-host";
import { BOT_TYPES } from "@engine/backend/ai/botFactory";
import { ASYNC_TURN_DAY_CHOICES } from "@engine/backend/config";
import {
  DAY_MS,
  type TurnClock,
  applyCreateOptionsSchema,
  oneOfOption,
  stringOption,
  type CreateOptionsSchema,
  type OptionValidator,
} from "@engine/sdk";

/** 登録済みボットを席に割り当てる playersConfig の書式 `bot:<uuid>` */
export const REGISTERED_BOT_SLOT_PREFIX = "bot:";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `bot:<uuid>` なら uuid を返す */
export const registeredBotIdOf = (slotType: string): string | null => {
  if (!slotType.startsWith(REGISTERED_BOT_SLOT_PREFIX)) return null;
  const id = slotType.slice(REGISTERED_BOT_SLOT_PREFIX.length);
  return UUID_PATTERN.test(id) ? id : null;
};

/**
 * スロットごとの種別（"human"、ボット種別、または登録済みボット `bot:<uuid>`）。
 * 登録済みボットの存在・公開範囲・オンラインの確認は部屋作成時に service 側で行う（ここは書式だけ）
 */
const playersConfig: OptionValidator = (v) => {
  if (!Array.isArray(v) || v.length > 16) return undefined;
  const allowed: readonly string[] = ["human", ...BOT_TYPES];
  return v.every(
    (t) => typeof t === "string" && (allowed.includes(t) || registeredBotIdOf(t) !== null),
  )
    ? v
    : undefined;
};

/**
 * どのゲームでも受け付ける、サーバーが解釈するキー。
 * clientSeed は Provably Fair の「クライアント側シード」なので受け取ってよい（serverSeed は不可）
 */
const COMMON_SCHEMA: CreateOptionsSchema = {
  clientSeed: stringOption(128),
  playersConfig,
  addAi: oneOfOption(BOT_TYPES),
  // 非同期対局: 1 手あたりの持ち時間（日）。指定するとエンジンの turnClock になる（engineOptionsFor）
  asyncTurnDays: oneOfOption(ASYNC_TURN_DAY_CHOICES),
};

/**
 * 検疫済みの部屋作成 options から、エンジンに渡す options を作る。
 * サーバーが解釈するキー（asyncTurnDays）をエンジンの設定（turnClock）に置き換える。
 * ルールセットの getInitialState にもこの options が渡るが、ルールセットは知らないキーを無視する
 */
export function engineOptionsFor(options: Record<string, unknown>): Record<string, unknown> {
  const { asyncTurnDays, ...rest } = options;
  if (typeof asyncTurnDays !== "number") return rest;
  const turnClock: Pick<TurnClock, "limitMs" | "async"> = {
    limitMs: asyncTurnDays * DAY_MS,
    async: true,
  };
  return { ...rest, turnClock };
}

/**
 * join-game で各プレイヤーが提出する clientSeed の検証（部屋作成オプションとは別の入口）。
 * Provably Fair: 部屋作成者だけでなく着席した全員の seed を合成するため、JOIN のたびに受け取る。
 * 不正な形式（文字列でない・長すぎる）なら undefined を返し、貢献なし（無視）として扱う
 */
export function sanitizeJoinSeed(raw: unknown): string | undefined {
  const v = stringOption(128)(raw);
  return typeof v === "string" ? v : undefined;
}

/**
 * クライアントから受け取った options を、そのゲームで許可しているキーだけに絞る。
 * 許可外のキー・型や範囲が合わない値は捨ててログに残す（エラーにはしない）。
 * @param gameType 正規化済みのゲームタイプ
 */
export function sanitizeCreateOptions(gameType: string, raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

  const def = gameRegistry.getDefinition(gameType);
  // 共通キーはゲームに上書きさせない（playersConfig 等の検証を弱められないように）
  const schema: CreateOptionsSchema = { ...(def?.createOptions ?? {}), ...COMMON_SCHEMA };
  // キーをまたぐ制約（例: 地雷の数 < マス数）は拡張機能に任せる。落とされたキーも記録する
  const { options: result, dropped } = applyCreateOptionsSchema(
    schema,
    raw as Record<string, unknown>,
    def?.refineCreateOptions,
  );

  if (dropped.length > 0) {
    const reserved = dropped.filter((k) =>
      (ENGINE_RESERVED_OPTION_KEYS as readonly string[]).includes(k),
    );
    console.warn(
      `[gameOptions] Dropped options for ${gameType}: ${dropped.join(", ")}` +
        (reserved.length > 0 ? ` (engine-reserved: ${reserved.join(", ")})` : ""),
    );
  }
  return result;
}
