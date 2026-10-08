// packages/shared/conformance/visibility.ts
//
// 状態のどの項目が誰に見えるかの一覧（uge-ext check・開発サーバー・インストール時の適合性テストの報告に載せる）。
// Secret で包んでいない項目は観戦者を含む全員に平文で届くので、手札・山札・正解などを包み忘れていないかを
// 作者が一覧で確かめられるようにする。対局を進めながら状態を何度か調べ、見つかった項目をまとめる（失敗にはしない）。
//
// 項目の書き方（パス）:
//   - オブジェクトの項目は "." でつなぐ（"board.cells"）
//   - 配列の要素は "[]"（"hands.{player}[]"）
//   - キーがプレイヤー ID なら "{player}"、席の番号（"1" / "-1" のような数字）なら "{seat}"
//   - Secret の中は調べない（Secret そのものを 1 項目として、誰に見えるかを書く）
import { isSecret } from "@engine/sdk";

/** Secret が誰に見えるか */
export type SecretAudience =
  /** 誰にも見えない（visibleTo が空。山札の並び順など） */
  | "nobody"
  /** パスの中のプレイヤー本人だけ（hands.{player} が本人にだけ見える、など） */
  | "owner"
  /** 一部のプレイヤー */
  | "some"
  /** 全員（visibleTo に "*"） */
  | "everyone";

export interface VisibilityReport {
  /** Secret で包まれていない項目（観戦者を含む全員に平文で届く）。エンジンが管理する項目は除く */
  public: string[];
  /** Secret で包まれた項目と、見える相手（調べた局面で見つかったもの全部） */
  secret: { path: string; audience: SecretAudience[] }[];
  /**
   * 平文で届く項目のうち、名前が秘密にしそうなもの（手札・山札・正解など）。
   * 公開してよい情報なら問題ない（確かめる手がかりとしての注意）
   */
  suspicious: string[];
}

/** エンジン・ホストが管理する項目（作者が包むものではないので一覧に出さない） */
const ENGINE_KEYS = new Set([
  "status",
  "message",
  "players",
  "activePlayers",
  "turnDeadline",
  "turnClock",
  "version",
  "hash",
  "prngConfig",
  "prngSecret",
  "stateHashes",
  // ターン・フェーズのヘルパー（defineFlowRuleset）が持つ手番の情報（全員に見せるもの）
  "flow",
]);

/** 秘密にしそうな名前（平文で届いていたら注意を出す） */
const SUSPICIOUS_NAME =
  /(^|[._[\]{}])(hands?|deck|decks|draw ?pile|secret|secrets|answer|answers|solution|solutions|hidden|private|roles?|mines?)($|[._[\]{}])/i;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

interface WalkContext {
  /** 席に着いているプレイヤー（キーがこれなら "{player}"） */
  players: Set<string>;
  /** 席の番号 → プレイヤー（キーが席の番号なら "{seat}"。本人の判定に使う） */
  seats: Map<string, string>;
}

/** 見つかった項目を集める（何局面分でも足していける） */
export class VisibilityCollector {
  readonly #public = new Set<string>();
  readonly #secret = new Map<string, Set<SecretAudience>>();

  /** 状態 1 つを調べる。playerIds は席に着いているプレイヤー（"{player}" への書き換えと本人の判定に使う） */
  collect(state: unknown, playerIds: readonly string[]): void {
    if (!isRecord(state)) return;
    const players = new Set(playerIds);
    // 席の番号 → 座っているプレイヤー（席で引く項目の「本人」を判定する）
    const seats = new Map<string, string>();
    if (isRecord(state.players)) {
      for (const [seat, id] of Object.entries(state.players)) {
        if (typeof id === "string") seats.set(seat, id);
      }
    }
    for (const [key, value] of Object.entries(state)) {
      if (ENGINE_KEYS.has(key)) continue;
      this.#walk(value, key, { players, seats }, undefined);
    }
  }

  #walk(value: unknown, path: string, ctx: WalkContext, owner: string | undefined): void {
    const { players, seats } = ctx;
    if (isSecret(value)) {
      const audience = audienceOf(value.visibleTo, owner);
      const set = this.#secret.get(path) ?? new Set<SecretAudience>();
      set.add(audience);
      this.#secret.set(path, set);
      return;
    }
    if (Array.isArray(value)) {
      // 要素が無い配列も「この項目は全員に見える」ことに変わりはない
      if (
        value.length === 0 ||
        value.every((v) => !isRecord(v) && !Array.isArray(v) && !isSecret(v))
      ) {
        this.#public.add(path);
        return;
      }
      for (const item of value) this.#walk(item, `${path}[]`, ctx, owner);
      return;
    }
    if (isRecord(value)) {
      const entries = Object.entries(value);
      if (entries.length === 0) {
        this.#public.add(path);
        return;
      }
      for (const [key, child] of entries) {
        if (players.has(key)) {
          this.#walk(child, `${path}.{player}`, ctx, key);
        } else if (/^-?\d+$/.test(key)) {
          this.#walk(child, `${path}.{seat}`, ctx, seats.get(key) ?? owner);
        } else {
          this.#walk(child, `${path}.${key}`, ctx, owner);
        }
      }
      return;
    }
    this.#public.add(path);
  }

  report(): VisibilityReport {
    const secretPaths = [...this.#secret.keys()];
    const all = [...this.#public, ...secretPaths];
    // 局面によって空（null・空の配列やオブジェクト）だったり中身があったりする項目は、中身の方だけを出す
    const hasChildren = (path: string) =>
      all.some((p) => p !== path && (p.startsWith(`${path}.`) || p.startsWith(`${path}[]`)));
    // ある局面では Secret、別の局面では平文（開いた手札など）の項目は、Secret の方に寄せず両方に出す
    const publicPaths = [...this.#public].filter((p) => !hasChildren(p)).sort();
    return {
      public: publicPaths,
      secret: secretPaths.sort().map((path) => ({
        path,
        audience: [...this.#secret.get(path)!].sort(),
      })),
      suspicious: publicPaths.filter((p) => SUSPICIOUS_NAME.test(p)),
    };
  }
}

function audienceOf(visibleTo: readonly string[], owner: string | undefined): SecretAudience {
  if (visibleTo.includes("*")) return "everyone";
  if (visibleTo.length === 0) return "nobody";
  if (owner !== undefined && visibleTo.length === 1 && visibleTo[0] === owner) return "owner";
  return "some";
}

/** 報告を人が読む形にする（uge-ext check の出力） */
export function formatVisibility(report: VisibilityReport, indent = "   "): string[] {
  const lines: string[] = [];
  const suspicious = new Set(report.suspicious);
  if (report.public.length > 0) {
    lines.push(`${indent}👁  visible to everyone (spectators included):`);
    for (const path of report.public) {
      lines.push(
        `${indent}     ${path}${suspicious.has(path) ? "   ⚠ wrap it in createSecret() if it should be hidden" : ""}`,
      );
    }
  }
  if (report.secret.length > 0) {
    lines.push(`${indent}🔒 Secret:`);
    for (const { path, audience } of report.secret) {
      lines.push(`${indent}     ${path} (${audience.join(", ")})`);
    }
  }
  return lines;
}
