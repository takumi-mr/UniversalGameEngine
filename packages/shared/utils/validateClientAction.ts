// packages/shared/utils/validateClientAction.ts
//
// クライアント（Socket.io / HTTP / gRPC）から届いたアクションの検証。
// 1. 構造: プレーンな JSON オブジェクトであること（プロトタイプ汚染キー・関数・Buffer・NaN などを拒否）、
//    サイズと深さの上限、`type` が文字列であること。`playerId` / `timestamp` はサーバーが付けるので落とす
// 2. スキーマ: ルールセットが `actionSchema` を持てば、それで型・必須項目・値の範囲を検証する
// 合法手かどうか（手番・盤面）はこの後にルールセットの `isValidAction` が判定する。
import type {
  ActionSchema,
  BaseGameAction,
  BaseGameState,
  GameRuleset,
} from "@engine/shared/GameRules";

/** アクション 1 件の JSON サイズ上限（バイト） */
export const CLIENT_ACTION_MAX_BYTES = 16 * 1024;
/** アクションのネストの深さ上限（配列・オブジェクト） */
export const CLIENT_ACTION_MAX_DEPTH = 8;
/** `type` の長さ上限 */
export const CLIENT_ACTION_TYPE_MAX_LENGTH = 64;

/** サーバーが付与する項目。クライアントの値は捨てる */
const SERVER_ASSIGNED_KEYS: ReadonlySet<string> = new Set(["playerId", "timestamp"]);
/** プロトタイプ汚染に使われるキー。値に関わらず拒否する */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export type ClientActionRejection =
  | "NOT_OBJECT"
  | "INVALID_TYPE"
  | "FORBIDDEN_KEY"
  | "INVALID_VALUE"
  | "TOO_DEEP"
  | "TOO_LARGE"
  | "SCHEMA";

export type ClientActionResult<TAction extends BaseGameAction> =
  | { ok: true; action: TAction }
  | { ok: false; reason: ClientActionRejection; message: string };

type StructuralRejection = "FORBIDDEN_KEY" | "INVALID_VALUE" | "TOO_DEEP";

const STRUCTURAL_MESSAGES: Record<StructuralRejection, string> = {
  FORBIDDEN_KEY: "Action contains a forbidden key",
  INVALID_VALUE: "Action contains a value that is not valid JSON",
  TOO_DEEP: `Action is nested deeper than ${CLIENT_ACTION_MAX_DEPTH}`,
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** JSON として表現できる値だけで構成されているかを深さ付きで確認する。通れば null */
const checkJsonValue = (value: unknown, depth: number): StructuralRejection | null => {
  if (value === null || typeof value === "boolean" || typeof value === "string") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : "INVALID_VALUE";
  if (depth >= CLIENT_ACTION_MAX_DEPTH) return "TOO_DEEP";
  if (Array.isArray(value)) {
    for (const item of value) {
      const err = checkJsonValue(item, depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) return "FORBIDDEN_KEY";
      const err = checkJsonValue(value[key], depth + 1);
      if (err) return err;
    }
    return null;
  }
  // 関数・bigint・symbol・undefined・Buffer・Date・Map など、JSON にならないもの
  return "INVALID_VALUE";
};

/**
 * クライアント由来の値を「`type` を持つプレーンな JSON オブジェクト」として検査し、
 * サーバー付与項目（`playerId` / `timestamp`）を落としたコピーを返す。スキーマ検証は含まない
 */
export const sanitizeClientAction = (input: unknown): ClientActionResult<BaseGameAction> => {
  if (!isPlainObject(input)) {
    return { ok: false, reason: "NOT_OBJECT", message: "Action must be a JSON object" };
  }
  const type = input.type;
  if (
    typeof type !== "string" ||
    type.length === 0 ||
    type.length > CLIENT_ACTION_TYPE_MAX_LENGTH
  ) {
    return { ok: false, reason: "INVALID_TYPE", message: "Action must have a string `type`" };
  }
  const structural = checkJsonValue(input, 0);
  if (structural)
    return { ok: false, reason: structural, message: STRUCTURAL_MESSAGES[structural] };

  const action: BaseGameAction & Record<string, unknown> = { type };
  for (const key of Object.keys(input)) {
    if (!SERVER_ASSIGNED_KEYS.has(key)) action[key] = input[key];
  }
  if (JSON.stringify(action).length > CLIENT_ACTION_MAX_BYTES) {
    return {
      ok: false,
      reason: "TOO_LARGE",
      message: `Action exceeds ${CLIENT_ACTION_MAX_BYTES} bytes`,
    };
  }
  return { ok: true, action };
};

/** ルールセットの `actionSchema`（静的 / state 依存の関数）を、現在の状態に対するスキーマに解決する */
export const resolveActionSchema = <
  TState extends BaseGameState,
  TAction extends BaseGameAction,
  TOptions,
>(
  rules: Pick<GameRuleset<TState, TAction, TOptions>, "actionSchema">,
  state: TState,
): ActionSchema<TAction> | undefined =>
  typeof rules.actionSchema === "function" ? rules.actionSchema(state) : rules.actionSchema;

/**
 * 構造の検査に加えて、ルールセットの `actionSchema` があればそれで検証し、通った値（スキーマの出力）を返す。
 * スキーマのないルールセットでは構造の検査だけになる（その場合の型・範囲の確認は `isValidAction` 頼み）。
 * state は state 依存のスキーマ（メタ系ルールセットのサブゲーム委譲）のために渡す
 */
export const validateClientAction = <
  TState extends BaseGameState,
  TAction extends BaseGameAction,
  TOptions,
>(
  rules: Pick<GameRuleset<TState, TAction, TOptions>, "actionSchema">,
  input: unknown,
  state: TState,
): ClientActionResult<TAction> => {
  const sanitized = sanitizeClientAction(input);
  if (!sanitized.ok) return sanitized;
  const schema = resolveActionSchema(rules, state);
  if (!schema) return { ok: true, action: sanitized.action as TAction };
  const parsed = schema.safeParse(sanitized.action);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "SCHEMA",
      message: `Action does not match schema: ${parsed.error.message}`,
    };
  }
  // playerId / timestamp はこの後サーバー（dispatchAction）が付けるので、ここでは TAction として扱う
  return { ok: true, action: parsed.data as TAction };
};
