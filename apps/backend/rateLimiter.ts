// apps/backend/rateLimiter.ts
//
// キーごとの簡易レート制限（固定長のスライディングウィンドウ）。
// インスタンスローカルなインメモリ計数なので、複数インスタンス構成では「インスタンス数 × limit」まで通りうる。
// 厳密な上限ではなく、乱造・連打の抑止として使う。
import {
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
  CREATE_GAME_RATE_LIMIT,
  CREATE_GAME_RATE_WINDOW_MS,
  CREATE_GAME_OPTIONS_MAX_BYTES,
  ANALYZE_BOT_POSITIONS_PER_MIN,
  ANALYZE_BUILTIN_POSITIONS_PER_MIN,
  ANALYZE_RATE_WINDOW_MS,
  HINT_RATE_LIMIT,
  HINT_RATE_WINDOW_MS,
  ROOM_PIN_RATE_LIMIT,
  ROOM_PIN_RATE_WINDOW_MS,
} from "@engine/backend/config";
import { rateLimited } from "@engine/backend/observability/metrics";

export class SlidingWindowRateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  /** キー → ウィンドウ内の要求時刻（昇順） */
  private readonly hits = new Map<string, number[]>();
  /** メトリクス（uge_rate_limited_total）のラベル。無ければ数えない */
  private readonly name?: string;

  constructor(limit: number, windowMs: number, name?: string) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.name = name;
  }

  /**
   * 要求を 1 件計上し、上限内なら true を返す。上限を超えたときは計上しない（拒否された連打で窓が延び続けないように）
   */
  public tryAcquire(key: string, now: number = Date.now()): boolean {
    return this.tryAcquireMany(key, 1, now);
  }

  /**
   * 要求を cost 件ぶん計上し、上限内なら true を返す（1 回の要求で重さが違うもの。解析の局面数など）。
   * 上限を超えるときは 1 件も計上しない
   */
  public tryAcquireMany(key: string, cost: number, now: number = Date.now()): boolean {
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (recent.length + cost > this.limit) {
      this.hits.set(key, recent);
      if (this.name) rateLimited.inc({ limiter: this.name });
      return false;
    }
    for (let i = 0; i < cost; i++) recent.push(now);
    this.hits.set(key, recent);
    // 呼ばれなくなったキーは消えないので、増えてきたらまとめて掃除する
    if (this.hits.size > 1024) this.sweep(now);
    return true;
  }

  /** ウィンドウ外の記録しか持たないキーを捨てる */
  public sweep(now: number = Date.now()): void {
    const since = now - this.windowMs;
    for (const [key, times] of this.hits) {
      if (times.every((t) => t <= since)) this.hits.delete(key);
    }
  }

  public clear(): void {
    this.hits.clear();
  }
}

/** 部屋作成のレート制限（ユーザー ID ごと） */
export const createGameLimiter = new SlidingWindowRateLimiter(
  CREATE_GAME_RATE_LIMIT,
  CREATE_GAME_RATE_WINDOW_MS,
  "create_game",
);

/** ヒントのレート制限（ユーザー ID ごと）。1 回ごとに AI の探索を回すので絞る */
export const hintLimiter = new SlidingWindowRateLimiter(
  HINT_RATE_LIMIT,
  HINT_RATE_WINDOW_MS,
  "hint",
);

/**
 * リプレイ解析のレート制限（ユーザー ID ごと、局面の数で数える）。評価器の種類ごとに別の枠:
 * 内蔵 AI はサーバーで探索するので絞り、登録済みボットは中継だけなので緩い
 */
export const analyzeLimiters = {
  builtin: new SlidingWindowRateLimiter(
    ANALYZE_BUILTIN_POSITIONS_PER_MIN,
    ANALYZE_RATE_WINDOW_MS,
    "analyze_builtin",
  ),
  bot: new SlidingWindowRateLimiter(
    ANALYZE_BOT_POSITIONS_PER_MIN,
    ANALYZE_RATE_WINDOW_MS,
    "analyze_bot",
  ),
};

/** プライベートの部屋の PIN を試す回数の制限（`user:<id>` と `ip:<addr>` の両方で数える。store/roomAccess.ts） */
export const roomPinLimiter = new SlidingWindowRateLimiter(
  ROOM_PIN_RATE_LIMIT,
  ROOM_PIN_RATE_WINDOW_MS,
  "room_pin",
);

/** ログイン / アカウント登録のレート制限（接続元 IP ごと） */
export const authLimiter = new SlidingWindowRateLimiter(
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
  "auth",
);

/**
 * 部屋作成の options のサイズを確かめる。
 * sanitizeCreateOptions は許可リストで絞るが、その前に巨大なペイロードを走査させないためのもの。
 * @param optionsJson options の JSON 文字列（Socket.io なら JSON.stringify 済みのもの、gRPC なら options_json）
 */
export const isCreateOptionsWithinLimit = (optionsJson: string | undefined): boolean =>
  optionsJson === undefined ||
  Buffer.byteLength(optionsJson, "utf8") <= CREATE_GAME_OPTIONS_MAX_BYTES;
