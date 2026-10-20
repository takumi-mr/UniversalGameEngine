// apps/backend/config.ts
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DEV_JWT_SECRET = "dev-only-insecure-jwt-secret";

/**
 * JWT の署名鍵。
 * - 本番（NODE_ENV=production）で未設定なら起動を拒否する（既定値のまま公開すると誰でもトークンを偽造できるため）
 * - 開発環境では警告を出して固定の開発用シークレットを使う
 */
function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length > 0) return secret;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "[config] JWT_SECRET is not set. Refusing to start in production with a default secret. " +
        "Set the JWT_SECRET environment variable.",
    );
  }
  console.warn(
    "[config] JWT_SECRET is not set — using an insecure development secret. " +
      "Set JWT_SECRET in .env before exposing this server.",
  );
  return DEV_JWT_SECRET;
}

export const JWT_SECRET = resolveJwtSecret();

/** アクセストークン（JWT）の有効期限（jsonwebtoken の書式。例: "24h", "7d"） */
export const JWT_EXPIRES_IN: string = process.env.JWT_EXPIRES_IN || "24h";

/**
 * リポジトリをインメモリ実装にするか（Redis / MongoDB 不要。1 プロセスだけで動く）。
 * - IN_MEMORY_STORE=true: DB なしで手元で動かす（e2e・ブラウザでの確認）。認証などの挙動は本番と同じ
 * - NODE_ENV=test（`bun test` が自動で設定する）: 単体テストが外部 DB に接続しないようにする
 * 強化学習の環境 API はゲームサーバーには無く、学習サーバー（apps/rl-server）にある
 */
export const useInMemoryStore = (): boolean =>
  process.env.IN_MEMORY_STORE === "true" || process.env.NODE_ENV === "test";

/**
 * 複数インスタンス構成（Socket.io の Redis アダプタ + インスタンス間通知）を有効にするか。
 * インメモリストアのときは常に単一プロセスなので無効。
 */
export const isClusterMode = (): boolean => !useInMemoryStore();

/**
 * gRPC サーバー（GameService: 外部ボット・gRPC クライアント）を起動するか。既定は起動する。
 * オフラインモード（デスクトップ版が起動する手元のサーバー）では使わないので GRPC_ENABLED=false にする
 */
export const GRPC_ENABLED: boolean = process.env.GRPC_ENABLED !== "false";

/**
 * 画面（apps/frontend のビルド dist/）をこのサーバーからも配るときのディレクトリ（routes/site.ts）。未設定なら配らない。
 * デスクトップ版のオフラインモードで「LAN に公開」したとき、他の PC がブラウザでこのサーバーを開くだけで遊べるように
 */
export const STATIC_DIR: string | undefined = process.env.STATIC_DIR || undefined;

export const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
export const MONGO_URL = process.env.MONGO_URL || "mongodb://localhost:27017";

/**
 * 対局中にリプレイ記録（MongoDB）へ履歴を追記し、メモリ / Redis の履歴を切り詰める間隔（手数）。
 * 小さいほど 1 手あたりの保存サイズが小さくなるが、MongoDB への書き込みが増える。
 */
export const REPLAY_FLUSH_SIZE = Math.max(1, Number(process.env.REPLAY_FLUSH_SIZE) || 100);

/**
 * 部屋作成（Socket.io `request-create-game` / gRPC `CreateGame`）の 1 ユーザーあたりのレート制限。
 * インスタンスごとのインメモリ計数なので厳密ではないが、部屋の乱造でストアを埋め尽くされるのを防ぐ程度に緩く設定する。
 */
export const CREATE_GAME_RATE_LIMIT = Math.max(1, Number(process.env.CREATE_GAME_RATE_LIMIT) || 20);
export const CREATE_GAME_RATE_WINDOW_MS = 60 * 1000;

/**
 * ログイン / アカウント登録（`POST /auth/login`, `POST /auth/register`）の接続元 IP ごとのレート制限。
 * パスワードの総当たりとアカウントの乱造を抑止する。createGame と同じくインスタンスローカルな計数。
 */
export const AUTH_RATE_LIMIT = Math.max(1, Number(process.env.AUTH_RATE_LIMIT) || 10);
export const AUTH_RATE_WINDOW_MS = 60 * 1000;

/**
 * Express の `trust proxy` 設定（未設定なら無効）。
 * ロードバランサ / リバースプロキシの後ろで動かすときに設定しないと、`req.ip` が全員プロキシのアドレスになり、
 * 認証のレート制限が全ユーザーで共有されてしまう。値は Express の書式（`1`、`loopback`、`10.0.0.0/8` など）。
 */
export const TRUST_PROXY: string | undefined = process.env.TRUST_PROXY || undefined;

/**
 * 登録済みボットのオンライン印（Redis）の TTL と、ServeBot ストリームを持つインスタンスがそれを延長する間隔。
 * インスタンスごと落ちても TTL で自然に消える。
 */
export const BOT_PRESENCE_TTL_MS = Math.max(
  1000,
  Number(process.env.BOT_PRESENCE_TTL_MS) || 30_000,
);
export const BOT_PRESENCE_REFRESH_MS = Math.max(
  500,
  Number(process.env.BOT_PRESENCE_REFRESH_MS) || Math.floor(BOT_PRESENCE_TTL_MS / 3),
);
/**
 * ボットの ServeBot ストリームが切れてから、着席中の部屋を離席（対局中なら敗北）させるまでの猶予。
 * プロセスの再起動や瞬断で全対局を落とさないため。再接続すれば予約は取り消される。
 */
/** 登録済みボットに評価（リプレイの解析）を依頼してから答えを待つ時間（ms、1 局面あたり） */
export const BOT_EVALUATION_TIMEOUT_MS = Math.max(
  100,
  Number(process.env.BOT_EVALUATION_TIMEOUT_MS) || 30_000,
);
export const BOT_OFFLINE_GRACE_MS = Math.max(0, Number(process.env.BOT_OFFLINE_GRACE_MS) || 60_000);
/** 1 ユーザーが登録できるボットの上限 */
export const BOTS_PER_USER_LIMIT = Math.max(1, Number(process.env.BOTS_PER_USER_LIMIT) || 20);

/**
 * 探索系 AI（minimax / mcts）の 1 手あたりの思考時間の上限（ms）。
 * 反復回数・深さの上限より先にこれに達したら、それまでの探索結果で指す
 */
export const AI_THINK_TIME_MS = Math.max(50, Number(process.env.AI_THINK_TIME_MS) || 2000);

/** ヒント（対局画面の「ヒント」ボタン）の 1 回あたりの思考時間（ms） */
export const HINT_THINK_TIME_MS = Math.max(50, Number(process.env.HINT_THINK_TIME_MS) || 1000);
/** ヒントを求められる回数（1 ユーザーあたり / 分） */
export const HINT_RATE_LIMIT = Math.max(1, Number(process.env.HINT_RATE_LIMIT) || 10);
export const HINT_RATE_WINDOW_MS = 60 * 1000;

/**
 * プライベートの部屋の PIN を試せる回数（ユーザーごと・接続元 IP ごと / 分）。
 * PIN は 6 桁なので、総当たりで当てられないように絞る（インスタンスローカルな計数）
 */
export const ROOM_PIN_RATE_LIMIT = Math.max(1, Number(process.env.ROOM_PIN_RATE_LIMIT) || 10);
export const ROOM_PIN_RATE_WINDOW_MS = 60 * 1000;

/** リプレイの解析（局面ごとの AI 評価）の 1 局面あたりの思考時間（ms） */
export const ANALYZE_THINK_TIME_MS = Math.max(50, Number(process.env.ANALYZE_THINK_TIME_MS) || 300);
/**
 * 解析できる局面の数（1 ユーザーあたり / 分）。依頼の回数ではなく局面の数で数え、評価器の種類ごとに別の枠を持つ
 * （複数の評価器を並べて比べるとき、評価器の数だけ依頼が増えても同じ局面数の枠で足りるように）。
 * - 内蔵 AI: サーバーの CPU で 1 局面 ANALYZE_THINK_TIME_MS 探索するので絞る（既定 600 局面 = 100 手の対局 6 本分）
 * - 登録済みボット: サーバーは中継するだけで、計算はボット側なので緩い（既定 3000 局面）
 */
export const ANALYZE_BUILTIN_POSITIONS_PER_MIN = Math.max(
  1,
  Number(process.env.ANALYZE_BUILTIN_POSITIONS_PER_MIN) || 600,
);
export const ANALYZE_BOT_POSITIONS_PER_MIN = Math.max(
  1,
  Number(process.env.ANALYZE_BOT_POSITIONS_PER_MIN) || 3000,
);
export const ANALYZE_RATE_WINDOW_MS = 60 * 1000;
export const ANALYZE_MAX_POSITIONS = 16;

/** 部屋作成時にクライアントから受け取る options（JSON）のサイズ上限（バイト） */
export const CREATE_GAME_OPTIONS_MAX_BYTES = Math.max(
  1,
  Number(process.env.CREATE_GAME_OPTIONS_MAX_BYTES) || 16 * 1024,
);

/**
 * ビルド済みの拡張機能（`uge-ext build` の出力）を置くディレクトリ。直下の各ディレクトリ（manifest.json があるもの）を
 * 起動時に読み込んでゲームとして登録し、`GET /extensions` と `/extensions/files/...` でフロントに配る。
 * 既定はリポジトリ直下の installed-extensions（gitignore 済み）。置いたコードはサーバーでそのまま実行されるので、
 * 管理者だけが書き込めるようにする
 */
export const EXTENSIONS_DIR: string =
  process.env.EXTENSIONS_DIR ||
  fileURLToPath(new URL("../../installed-extensions", import.meta.url));

/**
 * 管理者のユーザー名（環境変数 ADMIN_USERS。カンマ区切り、大文字小文字を区別しない）。
 * 拡張機能のインストール・無効化は管理者だけができる。未設定なら誰も管理者ではない
 */
export const adminUsers = (): ReadonlySet<string> =>
  new Set(
    (process.env.ADMIN_USERS ?? "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );

/** アップロードする拡張機能（.ugex）の大きさの上限（バイト）。MongoDB の 1 ドキュメントに収まる大きさにする */
export const EXTENSION_MAX_BYTES = Math.min(
  15 * 1024 * 1024,
  Math.max(1024, Number(process.env.EXTENSION_MAX_BYTES) || 10 * 1024 * 1024),
);

/**
 * 管理画面からインストールした拡張機能をファイルに残すディレクトリ（extensions/FileExtensionRepository.ts）。
 * 設定すると MongoDB / インメモリの代わりにこれを使う。デスクトップ版のオフラインモード（IN_MEMORY_STORE で 1 プロセス）で、
 * 入れた拡張機能が再起動で消えないように。1 プロセスだけが使う前提
 */
export const EXTENSIONS_STORE_DIR: string | undefined =
  process.env.EXTENSIONS_STORE_DIR || undefined;

/**
 * アップロードされた拡張機能を展開して読み込むローカルの置き場所（インスタンスごと。消えてもストアから作り直す）。
 * 既定は OS の一時ディレクトリの下
 */
export const EXTENSIONS_CACHE_DIR: string =
  process.env.EXTENSIONS_CACHE_DIR || join(tmpdir(), "uge-extension-cache");

/** インストール時の適合性テストの制限時間（ms）。終わらない（無限ループする）ルールを弾く */
export const EXTENSION_CONFORMANCE_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.EXTENSION_CONFORMANCE_TIMEOUT_MS) || 30_000,
);

/**
 * 拡張機能のリポジトリ（ストア）のカタログの URL（環境変数 EXTENSION_REPOSITORIES。カンマ区切り）。
 * 管理画面の「ストア」がここと、管理画面で足したリポジトリのカタログを読む（extensions/repositories.ts）。
 * ここに書いたものは画面から外せない。http(s) でないものは無視する
 */
export const extensionRepositoryUrls = (): string[] =>
  (process.env.EXTENSION_REPOSITORIES ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter((url) => /^https?:\/\//i.test(url));

/**
 * 管理画面で足したリポジトリに、サーバーの内側のアドレス（ループバック・プライベート・リンクローカルなど）を許すか
 * （環境変数 EXTENSION_REPOSITORY_ALLOW_PRIVATE=true。LAN に置いたリポジトリを使うとき）。
 * 既定では断る（管理者がサーバーから Redis・MongoDB・クラウドのメタデータを探れないように。extensions/networkGuard.ts）
 */
export const extensionRepositoryAllowPrivate = (): boolean =>
  process.env.EXTENSION_REPOSITORY_ALLOW_PRIVATE === "true";

/** リポジトリのカタログ・.ugex を取りに行くときの制限時間（ms） */
export const EXTENSION_REPOSITORY_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.EXTENSION_REPOSITORY_TIMEOUT_MS) || 15_000,
);

/** 読んだカタログを覚えておく時間（ms）。ストアの「再読み込み」で読み直せる */
export const EXTENSION_REPOSITORY_CACHE_MS = Math.max(
  0,
  Number(process.env.EXTENSION_REPOSITORY_CACHE_MS ?? 10 * 60_000) || 0,
);

/** 非同期対局（1 手 N 日）で選べる持ち時間（日） */
export const ASYNC_TURN_DAY_CHOICES = [1, 2, 3, 5, 7, 14] as const;

/**
 * 非同期対局の部屋を、誰も居ないまま残しておく時間（ms）。開始前（相手を待っている）と終局後の部屋に効く。
 * 対局中の非同期の部屋は誰も居なくても消さない（締切が来れば時間切れで終わる）
 */
export const ASYNC_ROOM_TIMEOUT_MS = Math.max(
  60_000,
  Number(process.env.ASYNC_ROOM_TIMEOUT_MS) || 7 * 24 * 60 * 60 * 1000,
);

/**
 * 監査ログ（管理・認証まわりの操作の記録。audit/）をファイルに残すディレクトリ。設定すると MongoDB / インメモリの
 * 代わりにこれを使う（デスクトップ版のオフラインモード）。1 プロセスだけが使う前提
 */
export const AUDIT_LOG_DIR: string | undefined = process.env.AUDIT_LOG_DIR || undefined;

/** 監査ログを残す日数（MongoDB は TTL インデックス、ファイルは月ごとのファイルを消す） */
export const AUDIT_RETENTION_DAYS = Math.max(1, Number(process.env.AUDIT_RETENTION_DAYS) || 365);

/**
 * Prometheus 形式のメトリクス（`GET /metrics`）を出すポート。未設定なら出さない。
 * 公開する API のポートとは分け、クラスタの中（Prometheus）からだけ届くようにする
 */
export const METRICS_PORT: number | undefined =
  process.env.METRICS_PORT !== undefined && process.env.METRICS_PORT !== ""
    ? Number(process.env.METRICS_PORT)
    : undefined;

/** ログの書式: "text"（既定。人が読む）か "json"（1 行 1 件。ログ基盤に集める） */
export const LOG_FORMAT: "text" | "json" = process.env.LOG_FORMAT === "json" ? "json" : "text";

/** HTTP のアクセスログを出すか（LOG_ACCESS=false で止める。/health と /metrics は出さない） */
export const LOG_ACCESS: boolean = process.env.LOG_ACCESS !== "false";
