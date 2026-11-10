// packages/sdk/GameRules.ts
import type { IGameRNG } from "@engine/sdk/IGameRNG";

// --- 1. エンジンが要求する「ルールの文法（契約）」 ---
// エンジンが状態を扱うための最低限の約束
export interface BaseGameState {
  status: "WAITING" | "PLAYING" | "FINISHED";
  message?: string;
  // { "1": "userIdA", "-1": "userIdB" } のようにロールとユーザーIDをマッピング
  players?: Record<string | number, string | null>;
  // アクティブな（現在手番・アクションを起こす権限がある）プレイヤーのIDリスト
  activePlayers?: string[];
  // ターンの制限時間（タイムスタンプ）。麻雀などの割り込みアクション（ポン・チー）待機時間に有用
  turnDeadline?: number;
  /**
   * 部屋の持ち時間（1 手あたり）。エンジンが管理する（ルールセットは書かない）。
   * 締切はルールセットの turnDeadline と早い方（`effectiveDeadline`）
   */
  turnClock?: TurnClock;
  // 状態のバージョン（差分更新の一貫性チェック用）
  version?: number;
  // 状態のハッシュ値（デスキンス検知用）
  hash?: string;
  // 乱数生成器の設定（Provably Fair用）
  prngConfig?: {
    serverSeedHash: string;
    clientSeed: string;
    nonce: number;
    // 各プレイヤーが JOIN 時に提出した seed の生値（playerId -> seed）。
    // combineClientSeedOnStart が有効なときだけ書き込まれ、START で clientSeed に合成される
    contributions?: Record<string, string>;
    // clientSeed の合成が完了済みか（合成は一度きり。二重実行防止のガード）
    finalized?: boolean;
  };
  // 過去のアクションによって生成された状態のハッシュ履歴 (リプレイ検証用)
  stateHashes?: string[];
}

/**
 * 部屋の持ち時間（1 手あたり）。部屋を作るときにホストがエンジンに渡し（`UniversalEngineOptions.turnClock`）、
 * エンジンが状態に記録して締切を引き直す。手番に新しいプレイヤーが加わったとき（と時間切れの処理の後）に
 * `deadline = そのアクションの timestamp + limitMs` になる。同じプレイヤーが続けて指す間（1 手番に複数の手、
 * 同時手番で誰かが指し終えた）は締切を延ばさない。締切は timestamp から決まるので、リプレイでも同じ値になる
 */
export interface TurnClock {
  /** 1 手（手番が回ってきてから指し終えるまで）の持ち時間（ms） */
  limitMs: number;
  /**
   * 非同期対局（日単位の持ち時間で、接続していなくても対局が続く）。
   * ホストは誰も居ない部屋を消さず、手番が回ってきたプレイヤーに通知する
   */
  async?: boolean;
  /** 今の手番の締切（epoch ms）。開始前・終局後は無い */
  deadline?: number;
  /** 今の手番が始まった時刻（epoch ms） */
  startedAt?: number;
  /**
   * 締切を引き直した回数（1 始まり）。ホストが「この手番の通知を送ったか」の目印に使う
   * （同じミリ秒に手番が 2 回変わっても区別できるように、時刻ではなく回数で見る）
   */
  sequence?: number;
}

// エンジンがアクションを識別するための最低限の約束
export interface BaseGameAction {
  type: string;
  playerId?: string; // サーバー側で検証・付与された送信元のユーザーID
  timestamp?: number; // アクションが発生した時刻
}

/**
 * クライアントから届く形のアクション: `playerId` / `timestamp` はサーバーが検証後に付けるので含まない。
 * ユニオン型にも分配される（`Omit` を直接使うと共通キーしか残らない）
 */
export type ClientActionShape<TAction extends BaseGameAction> = TAction extends unknown
  ? Omit<TAction, "playerId" | "timestamp">
  : never;

/**
 * クライアントから受け取ったアクションの形（型・必須項目・値の範囲）を検証するスキーマ。
 * zod のスキーマ（`z.object({...})` / `z.discriminatedUnion(...)`）をそのまま置ける最小のインターフェース。
 * `data` は TAction（から `playerId` / `timestamp` を除いた形）に代入可能でなければならないので、
 * スキーマと Action 型のずれはコンパイル時に分かる。
 * 合法手かどうか（手番・盤面）は従来どおり `isValidAction` が判定し、スキーマは「reduce が前提とする形」だけを保証する。
 */
export interface ActionSchema<TAction extends BaseGameAction> {
  safeParse(
    input: unknown,
  ):
    | { success: true; data: ClientActionShape<TAction> }
    | { success: false; error: { message: string } };
}

/**
 * エンジンが全ゲーム共通で受け付ける組み込みアクション（UniversalEngine.dispatch 参照）。
 * ルールセットの TAction に含まれていなくても dispatch できる。
 * - JOIN   : state.players の空席（slot 指定があればその席）に着席する。
 *            対局中（PLAYING）の着席はルールセットが JOIN を受け付ける場合だけ（途中で席を交代できるゲームなど）
 * - START  : 対局を開始する（ルールセットが START を扱わなければ status を PLAYING にする）
 * - TIMEOUT: 制限時間切れ。getTimeoutAction → RESIGN → 強制終了 の順に解決される
 * - LEAVE  : 離席。開始前・終局後は席を空けるだけ。対局中は敗北として扱い、
 *            ルールセットの LEAVE → RESIGN → 強制終了 の順に解決される（席は空けない）
 */
export type BuiltinAction =
  | { type: "JOIN"; playerId: string; slot?: string; timestamp?: number; clientSeed?: string }
  | { type: "START"; playerId?: string; timestamp?: number }
  | { type: "TIMEOUT"; playerId: string; timestamp: number }
  | { type: "LEAVE"; playerId: string; timestamp?: number };

/**
 * getMaskedState() が返す実際の形。Secret<T> はエンジンによって展開されるため、
 * 閲覧可能なプレイヤーには中身 T が、そうでなければ maskedValue（既定 "?"）が入る。
 * どちらになるかは閲覧者次第なので、Secret だった箇所は unknown として扱う。
 */
export type Masked<T> =
  T extends Secret<unknown>
    ? unknown
    : T extends (infer E)[]
      ? Masked<E>[]
      : T extends object
        ? { [K in keyof T]: Masked<T[K]> }
        : T;

// 勝敗結果を表す専用の型
export interface GameResult {
  isFinished: boolean;
  // 勝利したプレイヤーのIDリスト。
  // undefined: 勝敗未決 (isFinished: false時)
  // []: 引き分け (isFinished: true時)
  // ["playerId"]: 単独勝利
  // ["playerId1", "playerId2"]: 同時勝利（ゲームによる）
  winnerIds?: string[];
  /**
   * プレイヤーごとの利得（オプショナル）。ポーカーの獲得チップ・麻雀の点数・目数差のように、
   * 勝敗だけでは足りないゲームが、結果の大きさを伝える。値はそのゲームの単位のままでよい（高いほど良い）。
   * 書くときは `GameRuleset.scoreRange`（利得の取りうる範囲）も書く。探索 AI・学習の報酬・解析・総当たりは、
   * 範囲で 0〜1 に直した値（`normalizedUtility`）を使う。書かないゲームは、今までどおり winnerIds から
   * 勝ち 1・引き分け 0.5・負け 0 として扱う。勝者（winnerIds）と利得は別に決めてよい（勝者はレーティングが使う）
   */
  scores?: Record<string, number>;
  message?: string;
}

/** 利得（GameResult.scores）の取りうる範囲。探索・学習が利得を 0〜1 に直すのに使う */
export interface ScoreRange {
  /** 最悪の利得（これ以下は 0 になる） */
  min: number;
  /** 最良の利得（これ以上は 1 になる）。min より大きいこと */
  max: number;
}

/**
 * 閲覧制限のある情報を包むラッパー型
 * エンジンはこの型を見つけると、対象プレイヤー以外に対して自動的にマスク処理を行う。
 */
export interface Secret<T> {
  __isSecret: true;
  value: T;
  // 閲覧可能なプレイヤーIDのリスト。 "*" は全員。
  visibleTo: string[];
  // マスク時の代替値。未指定の場合はデフォルト（"?" など）が使用される
  maskedValue?: unknown;
}

export function createSecret<T>(value: T, visibleTo: string[], maskedValue?: unknown): Secret<T> {
  return { __isSecret: true, value, visibleTo, maskedValue };
}

export function isSecret(obj: unknown): obj is Secret<unknown> {
  return !!(obj && typeof obj === "object" && (obj as Record<string, unknown>).__isSecret === true);
}

export interface GameRuleset<
  TState extends BaseGameState,
  TAction extends BaseGameAction,
  TOptions = Record<string, unknown>,
> {
  // ゲームの初期状態を生成する関数
  getInitialState: (options?: TOptions, rng?: IGameRNG) => TState;

  /**
   * クライアント由来のアクションの形を検証するスキーマ (オプショナル。新規ルールセットでは必ず書く)。
   * サーバーはアクションを適用する前に `safeParse` し、通らなければ拒否する。通ったときは `data`
   * （zod の `z.object` なら未知のキーを落とした値）をアクションとして使うので、履歴・リプレイにも
   * 余計な項目は残らない。`playerId` / `timestamp` はサーバーが検証後に付けるのでスキーマに含めない。
   * スキーマが現在の状態に依存するとき（サブゲームの種類が状態で決まるメタ系ルールセット）は、
   * state を受け取ってスキーマを返す関数にする（他のゲームを種目に持つメタ系のゲームなど）。
   */
  actionSchema?: ActionSchema<TAction> | ((state: TState) => ActionSchema<TAction>);

  /**
   * rng を一切使わない（展開がシードに依存しない）ルールセットは false にする (オプショナル。既定は使う扱い)。
   * フロントはこれを見てクライアントシードの入力欄を出さない。宣言したのに rng を呼ぶと
   * `uge-ext check`（適合性テストの `noMathRandom`）が落とす。サブゲームを持つメタ系は種目次第なので付けない。
   */
  usesRng?: boolean;

  /**
   * 結果の利得（GameResult.scores）の取りうる範囲 (オプショナル。scores を返すなら必須)。
   * 探索 AI・学習の報酬・解析・総当たりが、範囲で利得を 0〜1 に直して使う（0 = 最悪、1 = 最良）。
   * 範囲の外の利得は端に丸める。ゼロ和のゲームなら、対称（例: { min: -X, max: X }）にすると、
   * 引き分け（利得 0）が 0.5 になる
   */
  scoreRange?: ScoreRange;

  /**
   * 開始（組み込みの START）をルールセットが扱う (オプショナル)。true なら、ルールセットが START を受け付けないとき
   * （人数がそろっていない等）にエンジンは組み込みの開始（status を PLAYING にする）をせず、START を拒否する。
   * 開始時に手番などを準備するルールセット（defineFlowRuleset で書いたもの）は、準備されないまま対局中に
   * ならないように true にする（defineFlowRuleset は常に true）
   */
  ownsStart?: boolean;

  // そのアクションが現在の状態で「合法手」かどうかを判定する関数
  isValidAction: (state: TState, action: TAction) => boolean;

  // アクションを受け取り、新しい状態を返す関数（Reducer）
  reduce: (state: TState, action: TAction, rng?: IGameRNG) => TState;

  // ゲームが終了したかどうか、誰が勝ったかを判定する関数
  checkWinCondition: (state: TState) => GameResult;

  // ゲームが終了したかどうか、誰が勝ったかを判定する関数
  applyWinResult?: (state: TState, result: GameResult) => TState;

  /**
   * @deprecated Secret<T>に移行
   * 隠匿情報（相手の手牌など）をマスク（伏せた）状態を作成する関数 (オプショナル)
   */
  maskState?: (state: TState, playerId: string) => TState;

  /**
   * 配信メタ（「その更新を生んだアクション」）を閲覧者ごとに隠す (オプショナル)。
   * アクション自体に他人へ見せてはいけない項目があるゲーム（秘密の入札・同時選択・人狼の夜行動など）だけ実装する。
   * 行動した本人（action.playerId === viewerId）には呼ばれず、そのまま届く。
   * 隠したい項目を落としたアクションを返す。null を返すとそのアクションは配信されない
   * （誰が行動したかも隠したい場合）。state はアクション適用後の状態。純粋関数であること
   */
  maskAction?: (state: TState, action: TAction, viewerId: string) => TAction | null;

  /**
   * 制限時間切れ（state.turnDeadline か部屋の持ち時間 state.turnClock の締切の経過）の際に、
   * playerId の代わりに自動実行するアクションを返す (オプショナル)。
   * エンジンは組み込みの TIMEOUT アクションを受け取るとこれを呼び、null なら RESIGN（受け付けなければ強制終了）にする。
   * 純粋関数であること（時刻は action.timestamp で渡される）
   */
  getTimeoutAction?: (state: TState, playerId: string) => TAction | null;

  // 特定のプレイヤーが現在実行可能な合法手の完全なリストを返す関数（AI用）
  getLegalActions: (state: TState, playerId: string) => TAction[];

  /**
   * isValidAction が拒否した手の理由を返す (オプショナル)。サーバーは拒否したときにこれを呼び、
   * 手を送ったプレイヤーだけに理由を返す（画面は `games.<type>.rejections.<code>` の文言で出す）。
   * 理由が分からなければ undefined（ホストの汎用の文言になる）。
   * state はマスク前の状態なので、理由・params に手を送った本人から見えない情報（相手の手札など）を含めない。
   * 純粋関数であること
   */
  explainInvalidAction?: (state: TState, action: TAction) => ActionRejection | undefined;
}

/**
 * 文言に埋め込む値（`{count}` など）。undefined の項目は埋め込まない（`{name}` のまま残る）。
 * undefined を許すのは、分岐ごとに項目の違う値を返す関数（`cond ? { params: { a } } : { params: { b } }`）を
 * 戻り値の型を書かずに書けるようにするため（TypeScript は欠けた項目を `?: undefined` として推論する）
 */
export type MessageParams = Record<string, string | number | undefined>;

/**
 * 手を拒否した理由。code は文言のキー（`games.<type>.rejections.<code>`）、
 * params は文言に埋め込む値（`{count}` など）
 */
export interface ActionRejection {
  code: string;
  params?: MessageParams;
}

/**
 * ゲームの全記録を保持するインターフェース。
 * 初期状態（またはシード）とアクションの履歴を保存し、完全な再現を可能にする。
 */
export interface GameRecord<TState extends BaseGameState, TAction extends BaseGameAction> {
  gameId: string;
  /** ゲームタイプ（GameDefinition.type）。バージョンを記録するようになる前の記録には無い */
  gameType?: string;
  /** 記録したときのルールのバージョン（GameDefinition.version）。無ければ LEGACY_RULES_VERSION */
  rulesVersion?: string;

  // 再現用
  initialState: TState;
  actions: TAction[];

  // RNG検証用
  serverSeedHash: string;
  clientSeed: string;
  // 各プレイヤーが提出した seed の生値（合成前の内訳）。透明性・検証用
  clientSeedContributions?: Record<string, string>;
  finalServerSeed?: string; // ゲーム終了後に開示可能

  // スナップショット（履歴を切り捨てて復旧する場合に使用）
  snapshotState?: TState;
  snapshotVersion?: number;

  // 各ステップでのハッシュ（検証用）
  stateHashes?: string[];
}
