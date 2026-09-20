// apps/backend/bots/types.ts
//
// 登録済みボット（外部プロセスが gRPC ServeBot で手番を受け取り SubmitTurn で指す）のモデルと永続化の契約。
//
// - ボットはユーザー（ownerUserId）が所有し、ボット専用トークン（`ugeb_...`）で認証する。
//   トークンは登録時に 1 回だけ返し、サーバーには SHA-256 のハッシュだけを保存する。
// - visibility: public なら誰でも部屋作成時に選べる。private なら所有者だけ。
// - オンライン状態は ServeBot ストリームが生きている間だけ立つ（Redis の TTL 付きキー。インスタンスメモリに置かない）。
// - ストリームが切れたら猶予（BOT_OFFLINE_GRACE_MS）の後に、着席中の部屋から LEAVE させる（scheduleOfflineForfeit）。

export type BotVisibility = "public" | "private";

export interface BotRecord {
  /** UUID。部屋作成時の playersConfig（`bot:<id>`）とセッションの BotSpec.botId で参照される */
  id: string;
  /** 所有者のユーザー名（JWT の userId） */
  ownerUserId: string;
  name: string;
  /** 対応するゲームタイプ（正規化済み） */
  gameTypes: string[];
  visibility: BotVisibility;
  /** ボットトークンの SHA-256（hex）。トークンを再発行すると変わる */
  tokenHash: string;
  createdAt: string;
}

export interface NewBot {
  ownerUserId: string;
  name: string;
  gameTypes: string[];
  visibility: BotVisibility;
  tokenHash: string;
}

export interface BotPatch {
  name?: string;
  gameTypes?: string[];
  visibility?: BotVisibility;
  tokenHash?: string;
}

export interface IBotRepository {
  createBot(bot: NewBot): Promise<BotRecord>;
  findById(id: string): Promise<BotRecord | null>;
  findByTokenHash(tokenHash: string): Promise<BotRecord | null>;
  listByOwner(ownerUserId: string): Promise<BotRecord[]>;
  /** 公開ボット。gameType を渡すとそれに対応するものだけ */
  listPublic(gameType?: string): Promise<BotRecord[]>;
  /** 存在しなければ null */
  updateBot(id: string, patch: BotPatch): Promise<BotRecord | null>;
  deleteBot(id: string): Promise<boolean>;

  // --- オンライン状態（ServeBot ストリームを持つインスタンスが定期的に更新する） ---
  /** オンライン印を ttlMs だけ延長する（なければ作る） */
  touchOnline(botId: string, ttlMs: number): Promise<void>;
  setOffline(botId: string): Promise<void>;
  /** 渡した ID のうちオンラインのもの */
  filterOnline(botIds: string[]): Promise<Set<string>>;

  // --- 切断後の猶予つき離席（空室クリーンアップと同じ予約 → 回収の形） ---
  scheduleOfflineForfeit(botId: string, at: number): Promise<void>;
  clearOfflineForfeit(botId: string): Promise<void>;
  /** 期限の来た予約を原子的に取り出す（複数インスタンスが同じボットを二重に処理しない） */
  claimDueOfflineForfeits(now: number): Promise<string[]>;
}
