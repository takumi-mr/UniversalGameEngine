// apps/backend/bots/service.ts
//
// 登録済みボットのユースケース（登録 / 一覧 / 更新 / トークン再発行 / 削除、トークン認証、着席時の解決）。
// ルート（routes/bots.ts）と gRPC（grpc-server.ts）、部屋作成（socket/index.ts）はここを呼ぶ。
import { gameRegistry } from "@engine/extension-host";
import { aiTensorRegistry } from "@engine/extension-host";
import "@engine/extension-host";
import { botRepo } from "@engine/backend/bots/botStore";
import { filterOnlineEvaluators } from "@engine/backend/bots/evaluation";
import { generateBotToken, hashBotToken, isBotToken } from "@engine/backend/bots/token";
import type { BotRecord, BotVisibility } from "@engine/backend/bots/types";
import { normalizeGameType } from "@engine/backend/store/sessionStore";
import { BOTS_PER_USER_LIMIT } from "@engine/backend/config";

export type BotErrorCode =
  | "BOT_NOT_FOUND"
  | "BOT_FORBIDDEN"
  | "BOT_NAME_INVALID"
  | "BOT_GAME_TYPES_INVALID"
  | "BOT_VISIBILITY_INVALID"
  | "BOT_LIMIT_REACHED";

export class BotError extends Error {
  readonly code: BotErrorCode;
  readonly status: number;
  constructor(code: BotErrorCode, status: number, message: string) {
    super(message);
    this.name = "BotError";
    this.code = code;
    this.status = status;
  }
}

export const BOT_NAME_MAX_LENGTH = 32;
const BOT_GAME_TYPES_MAX = 50;
const VISIBILITIES: readonly BotVisibility[] = ["public", "private"];

/** gRPC ボットが指せる（テンソルアダプタのある）ゲームタイプ。登録画面の選択肢に使う */
export const botPlayableGameTypes = (): string[] =>
  aiTensorRegistry.getRegisteredTypes().filter((t) => gameRegistry.getDefinition(t) !== undefined);

/** クライアントに返す形（tokenHash は含めない） */
export interface BotView {
  id: string;
  name: string;
  ownerUserId: string;
  gameTypes: string[];
  visibility: BotVisibility;
  online: boolean;
  /** 評価の依頼を受け付けて待ち受けている（リプレイの解析の評価器に選べる） */
  evaluator: boolean;
  /** 閲覧者が所有者か */
  mine: boolean;
  createdAt: string;
}

const toView = (
  bot: BotRecord,
  viewerUserId: string,
  online: boolean,
  evaluator = false,
): BotView => ({
  id: bot.id,
  name: bot.name,
  ownerUserId: bot.ownerUserId,
  gameTypes: bot.gameTypes,
  visibility: bot.visibility,
  online,
  evaluator: online && evaluator,
  mine: bot.ownerUserId === viewerUserId,
  createdAt: bot.createdAt,
});

const validateName = (name: unknown): string => {
  if (typeof name !== "string") throw new BotError("BOT_NAME_INVALID", 400, "name is required");
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > BOT_NAME_MAX_LENGTH) {
    throw new BotError("BOT_NAME_INVALID", 400, `name must be 1-${BOT_NAME_MAX_LENGTH} characters`);
  }
  return trimmed;
};

/**
 * 登録済みで、かつテンソルアダプタのあるゲームタイプ（正規化・重複除去）だけを通す。
 * gRPC ボットは観測テンソル / 行動 ID で指すので、アダプタのないゲームには着席しても手番が届かない
 */
const validateGameTypes = (gameTypes: unknown): string[] => {
  if (
    !Array.isArray(gameTypes) ||
    gameTypes.length === 0 ||
    gameTypes.length > BOT_GAME_TYPES_MAX
  ) {
    throw new BotError("BOT_GAME_TYPES_INVALID", 400, "gameTypes must be a non-empty array");
  }
  const result = new Set<string>();
  for (const raw of gameTypes) {
    if (typeof raw !== "string") {
      throw new BotError("BOT_GAME_TYPES_INVALID", 400, "gameTypes must be strings");
    }
    const type = normalizeGameType(raw);
    if (!gameRegistry.getDefinition(type)) {
      throw new BotError("BOT_GAME_TYPES_INVALID", 400, `Unknown game type: ${raw}`);
    }
    if (!aiTensorRegistry.getAdapter(type)) {
      throw new BotError(
        "BOT_GAME_TYPES_INVALID",
        400,
        `Game type ${type} has no tensor adapter and cannot be played by gRPC bots`,
      );
    }
    result.add(type);
  }
  return [...result];
};

const validateVisibility = (visibility: unknown): BotVisibility => {
  if (typeof visibility !== "string" || !(VISIBILITIES as readonly string[]).includes(visibility)) {
    throw new BotError("BOT_VISIBILITY_INVALID", 400, "visibility must be public or private");
  }
  return visibility as BotVisibility;
};

/** 所有者だけが触れる操作の共通チェック */
const requireOwned = async (userId: string, botId: string): Promise<BotRecord> => {
  const bot = await botRepo.findById(botId);
  if (!bot) throw new BotError("BOT_NOT_FOUND", 404, "Bot not found");
  if (bot.ownerUserId !== userId) throw new BotError("BOT_FORBIDDEN", 403, "Not your bot");
  return bot;
};

export interface RegisterBotInput {
  name: unknown;
  gameTypes: unknown;
  visibility?: unknown;
}

/** ボットを登録し、トークンを 1 回だけ返す */
export async function registerBot(
  ownerUserId: string,
  input: RegisterBotInput,
): Promise<{ bot: BotView; token: string }> {
  const name = validateName(input.name);
  const gameTypes = validateGameTypes(input.gameTypes);
  const visibility = validateVisibility(input.visibility ?? "private");
  if ((await botRepo.listByOwner(ownerUserId)).length >= BOTS_PER_USER_LIMIT) {
    throw new BotError(
      "BOT_LIMIT_REACHED",
      409,
      `You can register up to ${BOTS_PER_USER_LIMIT} bots`,
    );
  }
  const token = generateBotToken();
  const bot = await botRepo.createBot({
    ownerUserId,
    name,
    gameTypes,
    visibility,
    tokenHash: hashBotToken(token),
  });
  return { bot: toView(bot, ownerUserId, false), token };
}

/** 閲覧者が部屋作成時に選べるボット = 公開ボット + 自分のボット。gameType で絞れる */
export async function listBotsFor(viewerUserId: string, gameType?: string): Promise<BotView[]> {
  const type = gameType ? normalizeGameType(gameType) : undefined;
  const mine = (await botRepo.listByOwner(viewerUserId)).filter(
    (b) => !type || b.gameTypes.includes(type),
  );
  const pub = await botRepo.listPublic(type);
  const merged = new Map<string, BotRecord>();
  for (const bot of [...mine, ...pub]) merged.set(bot.id, bot);
  const bots = [...merged.values()];
  const ids = bots.map((b) => b.id);
  const online = await botRepo.filterOnline(ids);
  const evaluators = await filterOnlineEvaluators(ids);
  return bots.map((b) => toView(b, viewerUserId, online.has(b.id), evaluators.has(b.id)));
}

export async function listMyBots(userId: string): Promise<BotView[]> {
  const bots = await botRepo.listByOwner(userId);
  const ids = bots.map((b) => b.id);
  const online = await botRepo.filterOnline(ids);
  const evaluators = await filterOnlineEvaluators(ids);
  return bots.map((b) => toView(b, userId, online.has(b.id), evaluators.has(b.id)));
}

export async function updateBot(
  userId: string,
  botId: string,
  input: Partial<RegisterBotInput>,
): Promise<BotView> {
  await requireOwned(userId, botId);
  const patch: { name?: string; gameTypes?: string[]; visibility?: BotVisibility } = {};
  if (input.name !== undefined) patch.name = validateName(input.name);
  if (input.gameTypes !== undefined) patch.gameTypes = validateGameTypes(input.gameTypes);
  if (input.visibility !== undefined) patch.visibility = validateVisibility(input.visibility);
  const updated = await botRepo.updateBot(botId, patch);
  if (!updated) throw new BotError("BOT_NOT_FOUND", 404, "Bot not found");
  const online = await botRepo.filterOnline([botId]);
  return toView(updated, userId, online.has(botId));
}

/** トークンを再発行する（古いトークンは即座に無効になる） */
export async function rotateBotToken(userId: string, botId: string): Promise<string> {
  await requireOwned(userId, botId);
  const token = generateBotToken();
  await botRepo.updateBot(botId, { tokenHash: hashBotToken(token) });
  return token;
}

export async function deleteBot(userId: string, botId: string): Promise<void> {
  await requireOwned(userId, botId);
  await botRepo.deleteBot(botId);
}

/** ボットトークンを検証してレコードを返す。ボットトークンの形式でない・無効なら null */
export async function authenticateBotToken(token: string): Promise<BotRecord | null> {
  if (!isBotToken(token)) return null;
  return botRepo.findByTokenHash(hashBotToken(token));
}

export type SeatResolveFailure =
  | "BOT_NOT_FOUND"
  | "BOT_PRIVATE"
  | "BOT_UNSUPPORTED_GAME"
  | "BOT_OFFLINE";

/**
 * 部屋作成時に `bot:<id>` を席に割り当ててよいか確かめる。
 * 存在し、公開か作成者自身のもので、そのゲームに対応し、オンラインであること。
 */
export async function resolveBotForSeat(
  botId: string,
  requesterUserId: string,
  gameType: string,
): Promise<{ bot: BotRecord } | { error: SeatResolveFailure }> {
  const bot = await botRepo.findById(botId);
  if (!bot) return { error: "BOT_NOT_FOUND" };
  if (bot.visibility !== "public" && bot.ownerUserId !== requesterUserId) {
    return { error: "BOT_PRIVATE" };
  }
  if (!bot.gameTypes.includes(normalizeGameType(gameType)))
    return { error: "BOT_UNSUPPORTED_GAME" };
  if (!(await botRepo.filterOnline([botId])).has(botId)) return { error: "BOT_OFFLINE" };
  return { bot };
}

export type EvaluatorResolveFailure =
  | "BOT_NOT_FOUND"
  | "BOT_PRIVATE"
  | "BOT_UNSUPPORTED_GAME"
  | "EVALUATOR_OFFLINE";

/**
 * リプレイの解析の評価器に `bot:<id>` を使ってよいか確かめる。席に着けるボット（resolveBotForSeat）と同じく
 * 公開か自分のもので、そのゲームに対応していて、評価を受け付けて待ち受けていること
 */
export async function resolveBotEvaluator(
  botId: string,
  requesterUserId: string,
  gameType: string,
): Promise<{ bot: BotRecord } | { error: EvaluatorResolveFailure }> {
  const bot = await botRepo.findById(botId);
  if (!bot) return { error: "BOT_NOT_FOUND" };
  if (bot.visibility !== "public" && bot.ownerUserId !== requesterUserId) {
    return { error: "BOT_PRIVATE" };
  }
  if (!bot.gameTypes.includes(normalizeGameType(gameType)))
    return { error: "BOT_UNSUPPORTED_GAME" };
  if (!(await filterOnlineEvaluators([botId])).has(botId)) return { error: "EVALUATOR_OFFLINE" };
  return { bot };
}
