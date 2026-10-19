// packages/sdk/ui/board.ts
//
// ゲーム画面（盤面）とホストの契約。UI フレームワークに依存しない:
// ホストは要素を 1 つ渡して `mount(el, ctx)` を呼び、props が変わるたびに `update`、画面を閉じるときに `unmount` する。
// 盤面は `ctx.send` でアクションを返す。Vue で書くなら `defineVueBoard`（`@engine/sdk/vue`）で包む。
// Three.js・Babylon.js・Unity(WebGL) などは mount の中で canvas を作って直接描けばよい。
// このファイルは Vue も DOM の実装も import しない（バックエンドからも型として参照できる）。
import type { BaseGameAction, BaseGameState, GameRuleset } from "@engine/sdk/GameRules";
import type { IGameEngine } from "@engine/sdk/GameEngine";

/**
 * ホスト（対局画面・リプレイ画面）が盤面に渡す props。
 * mount 時に `ctx.props` で渡し、以後は変わるたびに {@link MountedBoard.update} で渡し直す。
 */
export interface GameBoardProps<S extends BaseGameState> {
  /** 閲覧者視点でマスク済みの状態（Secret は展開済み。`revealed()` で読む） */
  state: S;
  /** 自分の ID。観戦者・リプレイでは "SPECTATOR" か未指定 */
  myPlayerId?: string;
  /** 部屋 ID（リプレイでは記録 ID か "replay"） */
  gameId?: string;
  /** サーバー時刻とのずれ（ms）。サーバー時刻 = Date.now() - clockSkew。締切・リアルタイム系で使う */
  clockSkew?: number;
  /**
   * おすすめの手（ヒント・ヘルプの図解・チュートリアル）。ui.help.hints を true にした盤面は、
   * これを目立たせて描く（マスを光らせるなど）。state が変わったら次の props で消える
   */
  hint?: BaseGameAction;
}

/**
 * ホストが盤面に提供するサービス。
 * 拡張機能はエンジンの実装を import できないので、ローカルでルールを進めるエンジンが要るとき
 * （クライアント側予測など）はホストに作ってもらう。
 */
export interface GameHost {
  /**
   * サーバーと同じ仕組みでルールセットを動かすローカルのエンジンを作る。
   * クライアント側予測（`@engine/sdk/prediction` の PredictiveEngine）に渡す
   */
  createLocalEngine<TState extends BaseGameState, TAction extends BaseGameAction>(
    ruleset: GameRuleset<TState, TAction>,
    options?: Record<string, unknown>,
  ): IGameEngine<TState, TAction>;
}

/**
 * ホストの文言（拡張機能の messages を含む）。フレームワークを使わない盤面が、Vue の盤面の `useI18n().t` と
 * 同じ文言を読むためのもの。キーも同じ（`games.<type>.board.xxx`）。
 *
 * 文言の書式は **vue-i18n のメッセージ構文**（ホストが vue-i18n で読む。Vue の盤面の `t` と同じ結果になる）:
 * `{name}` は params で埋める、`@:key` は別の文言への参照、`|` は複数形の区切り。`@` `{` `}` `|` を文字として出すには
 * `{'@'}` / `{'{'}` / `{'}'}` / `{'|'}` と書く（`mail@example.com` のように書くと読めない）。
 * 適合性テスト（`uge-ext check` の messageSyntax）が、書けない文言を見つける
 */
export interface BoardI18n {
  /** 今の言語（"ja" / "en" など） */
  readonly locale: string;
  /**
   * 文言を引く。`{name}` を params で埋める。無いキー・書式の誤りで読めない文言はキーをそのまま返す（例外を投げない。
   * ホストの実装は guardBoardTranslate で包む）
   */
  t(key: string, params?: Record<string, string | number>): string;
  /** 言語が変わったら呼ぶ。返した関数で解除する（unmount で必ず解除する） */
  onChange(listener: () => void): () => void;
  /**
   * 今の言語の文言の木（JSON。無い言葉は既定の言語で埋めてある）。盤面の iframe の中で、盤面が自分の vue-i18n などを
   * 用意するためのもの（defineVueBoard が使う）。ホストのページの中では無い（ホストの i18n をそのまま使う）。SDK 0.1.17 から
   */
  readonly messages?: Readonly<Record<string, unknown>>;
}

/**
 * ホスト向け: 文言を引く関数（vue-i18n の t など）を、BoardI18n.t の約束どおり例外を投げないものにする。
 * 書式の誤り（`@` をそのまま書いたなど）で読めない文言はキーを返し、キーごとに 1 回だけ警告する
 * （文言 1 つのせいで盤面が描けなくならないように）
 */
export function guardBoardTranslate(
  translate: (key: string, params: Record<string, string | number>) => string,
  warn: (message: string) => void = (message) => console.warn(message),
): (key: string, params?: Record<string, string | number>) => string {
  const warned = new Set<string>();
  return (key, params = {}) => {
    try {
      return translate(key, params);
    } catch (err) {
      if (!warned.has(key)) {
        warned.add(key);
        warn(
          `[i18n] "${key}" could not be translated (${err instanceof Error ? err.message : String(err)}). ` +
            "Board texts use the vue-i18n message syntax: write {'@'} / {'{'} / {'}'} / {'|'} for a literal character.",
        );
      }
      return key;
    }
  };
}

/** mount に渡す文脈 */
export interface BoardContext<S extends BaseGameState, A extends BaseGameAction> {
  /**
   * ホストの文言（フレームワークを使わない盤面向け）。SDK 0.1.15 より前のホストには無いので、
   * 無いときはキーなどで代わりに描く。Vue の盤面は使わない（`useI18n` で同じものを読む）
   */
  i18n?: BoardI18n;
  /** 最初の props */
  props: GameBoardProps<S>;
  /** アクションをサーバーへ送る（リプレイでは何もしない） */
  send(action: A): void;
  /** ホストのサービス */
  host: GameHost;
  /**
   * ホストが UI フレームワークごとに渡す統合（キーはフレームワーク名。Vue なら "vue"）。
   * ホストと同じ i18n・UI ライブラリを使いたい盤面のためのもので、フレームワークを使わない盤面は読まない。
   * 中身はフレームワーク側の SDK（`defineVueBoard` など）が検査してから使う
   */
  integrations: Readonly<Record<string, unknown>>;
}

/** mount した盤面の操作 */
export interface MountedBoard<S extends BaseGameState> {
  /** props が変わった（状態の更新・視点の切り替え） */
  update(props: GameBoardProps<S>): void;
  /** 画面を閉じる。作った要素・イベント・WebGL コンテキストなどをすべて片付ける */
  unmount(): void;
}

/**
 * 盤面。`ui.board` から遅延ロードされる。
 * mount は el の中身を自由に使ってよいが、el の外（document.body など）に置いたものは unmount で必ず外す
 */
export interface GameBoard<S extends BaseGameState, A extends BaseGameAction> {
  mount(el: HTMLElement, ctx: BoardContext<S, A>): MountedBoard<S>;
}

/** レジストリに入れるときの型を消した盤面 */
export type AnyGameBoard = GameBoard<BaseGameState, BaseGameAction>;

/** 型推論のためのヘルパー。フレームワークを使わない盤面は `export default defineGameBoard({ mount(el, ctx) {...} })` */
export function defineGameBoard<S extends BaseGameState, A extends BaseGameAction>(
  board: GameBoard<S, A>,
): GameBoard<S, A> {
  return board;
}
