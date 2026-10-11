// apps/backend/auth/types.ts
//
// アカウント（ユーザー）のモデルと永続化の契約。
//
// 認証方式は「ID / パスワード」だけだが、後から OAuth（Google / GitHub 等）を足せるように
// 「ユーザー」と「そのユーザーに紐づく認証手段（identity）」を分けて持つ。
//   - パスワード認証: passwordHash を持つ（OAuth だけで登録したユーザーは null）
//   - OAuth: identities に { provider, subject } を追加し、findByIdentity で引く
// どの手段で認証しても最後は同じ JWT（auth/token.ts の signUserToken）を発行する。

/** 認証手段の種別。OAuth を足すときはここに provider 名を追加する */
export type AuthProvider = "password";

/** 外部 ID プロバイダとの紐づけ（OAuth 用。パスワード認証では使わない） */
export interface UserIdentity {
  provider: AuthProvider;
  /** プロバイダ側のユーザー ID（OIDC の sub 等） */
  subject: string;
  linkedAt: string;
}

/**
 * ユーザーの永続化レコード。
 * `username` は一意なハンドル（大文字小文字を区別せず一意、変更不可）で、
 * JWT の userId・対局の席（state.players）・チャットの送信者など、サーバー全体で「プレイヤー ID」として使われる。
 */
export interface UserRecord {
  /** 内部 ID（UUID）。ユーザー名とは別に持ち、将来ユーザー名の変更や OAuth 連携の主キーに使う */
  id: string;
  username: string;
  /** 大文字小文字を無視した一意性判定用（`username.toLowerCase()`） */
  usernameLower: string;
  /** パスワード認証のハッシュ（`Bun.password`）。パスワードを持たないユーザーは null */
  passwordHash: string | null;
  identities: UserIdentity[];
  createdAt: string;
  /** ゲーム種別ごとのレーティング情報（キーは正規化された gameType） */
  ratings?: Record<string, UserGameRating>;
  /**
   * 管理画面で任命された管理者なら、その記録。環境変数 ADMIN_USERS の管理者はここに載らない
   * （判定は auth/admin.ts の isAdmin が両方を見る）
   */
  admin?: AdminGrant;
}

/** 管理者の任命の記録 */
export interface AdminGrant {
  /** 任命した管理者のユーザー名 */
  grantedBy: string;
  grantedAt: string;
}

/** ゲーム毎のユーザーレーティング */
export interface UserGameRating {
  rating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  lastUpdated: string;
  /** レーティング偏差（Glicko 用） */
  ratingDeviation?: number;
}

/** リーダーボードのエントリ */
export interface LeaderboardEntry {
  username: string;
  rating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  /** レーティング偏差（Glicko 用） */
  ratingDeviation?: number;
}

/** 登録時に受け取る値（id / createdAt などはリポジトリが採番する） */
export interface NewUser {
  username: string;
  passwordHash: string | null;
  identities?: UserIdentity[];
}

export interface IUserRepository {
  /**
   * ユーザーを作る。ユーザー名（大文字小文字を無視）が既に使われていれば null を返す。
   * 一意性の判定は保存先（MongoDB の unique index / Map）で原子的に行う。
   */
  createUser(user: NewUser): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  /** OAuth 用: プロバイダのユーザー ID から引く */
  findByIdentity(provider: AuthProvider, subject: string): Promise<UserRecord | null>;
  /** パスワードのハッシュを差し替える。ユーザーがいなければ false */
  setPasswordHash(username: string, passwordHash: string): Promise<boolean>;
  /** OAuth 用: 既存ユーザーに認証手段を追加する。ユーザーがいなければ false */
  linkIdentity(userId: string, identity: UserIdentity): Promise<boolean>;
  /** ユーザーの各ゲームレーティングを取得。存在しない場合は空オブジェクト */
  getRatings(username: string): Promise<Record<string, UserGameRating>>;
  /** ユーザーの特定ゲームのレーティングと勝敗数を更新。ユーザーが存在しなければ null */
  updateRating(
    username: string,
    gameType: string,
    change: { newRating: number; outcome: "win" | "loss" | "draw"; newRatingDeviation?: number },
  ): Promise<UserGameRating | null>;
  /** ゲームごとのレーティングランキングを取得 */
  getLeaderboard(gameType: string, limit?: number): Promise<LeaderboardEntry[]>;
  /** 管理者に任命する（grant）・解除する（null）。ユーザーがいなければ null、いれば更新後のレコード */
  setAdmin(username: string, grant: AdminGrant | null): Promise<UserRecord | null>;
  /** 管理画面で任命された管理者の一覧（任命の古い順） */
  listAdmins(): Promise<UserRecord[]>;
}
