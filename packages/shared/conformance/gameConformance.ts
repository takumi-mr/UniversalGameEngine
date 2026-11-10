// packages/shared/conformance/gameConformance.ts
//
// ゲームの定義 1 つについて、エンジンに載せてよいかの最低限の確認（適合性テスト）を行う。
// 拡張機能をインストールするとき（バックエンドの適合性テストの Worker）に使う。
// __tests__/conformance/ の bun:test 版と同じ観点を、テストランナーなしで結果（レポート）として返す。
//
// 確認すること:
// - actionSchema を持つ（サーバーはクライアントのアクションをこれで検証する）
// - 着席 → 開始 → 合法手を選んで進める、を例外なく続けられる（reduce が状態を書き換えると凍結で例外になる）
// - 同じシードなら同じ結果になる（リプレイ・再現性）
// - Math.random を使わない（乱数は IGameRNG 経由のみ）
// - ルールセット自身が合法と認める手は actionSchema を通る（AI の着手も同じ検証を通るため）
// - 全員分のマスクした状態を作れて、JSON にできる（配信できる）
// - 作成時オプションの既定値（部屋作成画面の初期値）が自分の検証を通り、省いたときと同じ初期状態になる
// - GameDefinition.minPlayers の人数がそろえば開始できる（サーバーはその人数で START する）
// - 終局した状態でも checkWinCondition が決着を返す（勝者の記録・レーティングは終局した後に評価し直す）
// - 決定化（GameDefinition.determinizer）があれば、探索 AI との契約を満たす（checkDeterminizer）
// - 文言（ui.messages）のうち vue-i18n が読むもの（盤面の文言・名前など）が、vue-i18n の構文として正しい（messageSyntax.ts）
// あわせて、状態のどの項目が誰に見えるか（visibility.ts）と、作者への知らせ（notes。決定化が無い等）を
// 報告に載せる（どちらも失敗にはしない）
import {
  applyCreateOptionsSchema,
  isValidScoreRange,
  type AnyGameDefinition,
  type BaseGameAction,
} from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { deepFreeze } from "@engine/shared/utils/freeze";
import { createSearchRng } from "@engine/shared/ai/searchUtils";
import { VisibilityCollector, type VisibilityReport } from "@engine/shared/conformance/visibility";
import { checkMessageSyntax } from "@engine/shared/conformance/messageSyntax";
import { seatCountOf, withSeatCount } from "@engine/shared/seats";

export interface ConformanceCheck {
  name: string;
  ok: boolean;
  /** 失敗の理由（最初の 1 件） */
  detail?: string;
}

export interface ConformanceReport {
  type: string;
  ok: boolean;
  checks: ConformanceCheck[];
  /** 状態のどの項目が誰に見えるか（対局を進めて調べたもの。情報で、ok には影響しない） */
  visibility?: VisibilityReport;
  /** 作者への知らせ（失敗ではないが、知っておくとよいこと。ok には影響しない） */
  notes?: ConformanceNote[];
}

/** 作者への知らせ */
export interface ConformanceNote {
  /** NO_DETERMINIZER: 隠し情報があるのに決定化が無い */
  code: "NO_DETERMINIZER";
  message: string;
}

export interface ConformanceOptions {
  /** 1 局で進める手数の上限 */
  maxSteps?: number;
  seeds?: { clientSeed: string; serverSeed: string }[];
}

const DEFAULT_SEEDS = [
  { clientSeed: "conformance-a", serverSeed: "server-a" },
  { clientSeed: "conformance-b", serverSeed: "server-b" },
];

/** サーバーが付与する項目を落とす（クライアントから届く形にする）。メタ系の subAction も同様 */
function clientShape(action: BaseGameAction): BaseGameAction {
  const copy: BaseGameAction & { subAction?: BaseGameAction } = { ...action };
  delete copy.playerId;
  delete copy.timestamp;
  if (copy.subAction) copy.subAction = clientShape(copy.subAction);
  return copy;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

interface PlayoutResult {
  hashes: string[];
  /** 検証した手のうち、スキーマに通らなかった最初のもの */
  schemaFailure?: string;
  maskFailure?: string;
  /** 着席して START しても開始しなかった（WAITING のまま） */
  startFailure?: boolean;
  /** 終局した状態で checkWinCondition が決着を返さなかった */
  finishedResultFailure?: boolean;
  /** 終局した結果が利得（scores）を返した（scores の検査を出す） */
  returnedScores?: boolean;
  /** 利得（scores）の不備（範囲が無い・全員分が無い・有限でない・範囲の外） */
  scoresFailure?: string;
}

/**
 * 結果の利得（GameResult.scores）の確認。全員分が有限の数で、ルールセットが範囲（scoreRange）を書いていて、
 * 利得が範囲に収まっていること（範囲は探索・学習・解析が利得を 0〜1 に直すのに使う）
 */
function checkScores(
  def: AnyGameDefinition,
  scores: Record<string, number>,
  playerIds: readonly string[],
): string | undefined {
  const range = def.ruleset.scoreRange;
  if (!isValidScoreRange(range)) {
    return "checkWinCondition returned scores, but the ruleset has no valid scoreRange ({ min, max } with min < max)";
  }
  for (const id of playerIds) {
    const value = scores[id];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `scores has no finite number for ${id} (give every seated player a score)`;
    }
    if (value < range.min || value > range.max) {
      return `the score of ${id} (${value}) is outside scoreRange [${range.min}, ${range.max}]`;
    }
  }
  return undefined;
}

function playout(
  def: AnyGameDefinition,
  playerCount: number,
  seed: { clientSeed: string; serverSeed: string },
  maxSteps: number,
  visibility?: VisibilityCollector,
): PlayoutResult {
  const playerIds = Array.from({ length: playerCount }, (_, i) => `player-${i + 1}`);
  // reduce に渡す状態を凍結し、書き換えるルールを例外にする（エンジンは本番では凍結しないので、ここで必ず行う。
  // エンジンは reduce の前に状態を複製しているので、凍結しても他に影響しない）。
  // クラスで書いたルールセット（メソッドがプロトタイプにある・private フィールドを使う）も壊さないよう、
  // reduce だけを差し替え、他は元のオブジェクトに束縛して渡す
  const original = def.ruleset;
  const reduce: typeof original.reduce = (state, action, rng) =>
    original.reduce(deepFreeze(state), action, rng);
  const ruleset = new Proxy(original, {
    get(target, key) {
      if (key === "reduce") return reduce;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const engine = new UniversalEngine(ruleset, {
    ...seed,
    ...withSeatCount({}, playerCount),
    players: playerIds,
    playerIds,
  });
  for (const playerId of playerIds) engine.dispatch({ type: "JOIN", playerId });
  engine.dispatch({ type: "START", playerId: playerIds[0] });

  const result: PlayoutResult = { hashes: [engine.getState().hash ?? ""] };
  // サーバーは GameDefinition.minPlayers の人数がそろうと START する。それで開始しないと部屋が始まらない
  if (engine.getState().status === "WAITING") result.startFailure = true;
  for (let step = 0; step < maxSteps; step++) {
    const state = engine.getState();
    visibility?.collect(state, playerIds);
    if (state.status === "FINISHED") break;
    const active = state.activePlayers?.length ? state.activePlayers : playerIds;
    let next: BaseGameAction | null = null;
    for (const pid of active) {
      const legal = engine.getLegalActions(pid);
      for (const action of legal) {
        if (result.schemaFailure || !def.ruleset.isValidAction(state, action)) continue;
        const checked = engine.validateClientAction(clientShape(action));
        if (!checked.ok) {
          result.schemaFailure = `${JSON.stringify(clientShape(action))}: ${checked.message}`;
        }
      }
      if (legal.length > 0 && !next) next = legal[step % legal.length]!;
    }
    if (!next) break;
    engine.dispatch(next);
    result.hashes.push(engine.getState().hash ?? "");
  }
  visibility?.collect(engine.getState(), playerIds);
  // 終局した状態を評価し直しても決着になること（status を見て「決着なし」を返すと勝者が分からなくなる）
  const last = engine.getState();
  if (last.status === "FINISHED" && !def.ruleset.checkWinCondition(last).isFinished) {
    result.finishedResultFailure = true;
  }

  const finalResult = last.status === "FINISHED" ? def.ruleset.checkWinCondition(last) : undefined;
  if (finalResult?.scores) {
    result.returnedScores = true;
    result.scoresFailure = checkScores(def, finalResult.scores, playerIds);
  }

  for (const pid of [...playerIds, "SPECTATOR"]) {
    try {
      JSON.stringify(engine.getMaskedState(pid));
    } catch (err) {
      result.maskFailure ??= `${pid}: ${errorText(err)}`;
    }
  }
  return result;
}

/**
 * 作成時オプションの既定値の確認。部屋作成画面は既定値を初期値として送るので、
 * 既定値が検証で落ちたり、ルールセットが省いたときに使う値とずれていたりすると、既定のまま作った部屋のルールが変わってしまう
 */
function checkCreateOptionDefaults(
  def: AnyGameDefinition,
  seed: { clientSeed: string; serverSeed: string },
): string | undefined {
  const schema = def.createOptions ?? {};
  const defaults = Object.fromEntries(
    Object.entries(schema).flatMap(([key, validate]) =>
      validate.field?.default !== undefined ? [[key, validate.field.default] as const] : [],
    ),
  );
  if (Object.keys(defaults).length === 0) return undefined;
  const { dropped } = applyCreateOptionsSchema(schema, defaults, def.refineCreateOptions);
  if (dropped.length > 0) return `The default value of ${dropped.join(", ")} is rejected`;

  const playerIds = Array.from(
    { length: Math.max(1, def.minPlayers) },
    (_, i) => `player-${i + 1}`,
  );
  // hash は自動で計算されないことがあるので、状態そのものを比べる
  const initial = (options: Record<string, unknown>) =>
    JSON.stringify(
      new UniversalEngine(def.ruleset, {
        ...options,
        ...seed,
        players: playerIds,
        playerIds,
      }).getState(),
    );
  if (initial(defaults) !== initial({})) {
    return `The defaults (${JSON.stringify(defaults)}) give a different initial state from omitting them`;
  }
  return undefined;
}

/** 合法手を比べられる形にする（時刻は比べない） */
const legalKeys = (actions: BaseGameAction[]) =>
  actions.map(({ timestamp: _t, ...rest }) => JSON.stringify(rest)).sort();

/**
 * 決定化（GameDefinition.determinizer）が探索 AI との契約を満たすか。対局を進めながら、見えない情報がある
 * プレイヤーの視点ごとに確かめる:
 * - 決定化した局面で、そのプレイヤーの合法手が本物の局面と同じ（見えている情報を変えていない）
 * - 決定化した局面をそのプレイヤーの視点でマスクし直すと、元のマスク済みの状態に戻る
 *   （見えない部分を Secret で包み直していて、見えている値を書き換えていない）
 * - その合法手を reduce に渡しても例外にならない（ルールがそのまま動く）
 * 決定化が無ければ undefined（確かめない）。誤りがあれば最初の 1 件を返す
 */
function checkDeterminizer(
  def: AnyGameDefinition,
  seed: { clientSeed: string; serverSeed: string },
  maxSteps: number,
): string | undefined {
  const determinizer = def.determinizer;
  if (!determinizer) return undefined;
  const rng = createSearchRng(7);
  const playerIds = Array.from(
    { length: Math.max(1, def.minPlayers) },
    (_, i) => `player-${i + 1}`,
  );
  const engine = new UniversalEngine(def.ruleset, { ...seed, players: playerIds, playerIds });
  for (const playerId of playerIds) engine.dispatch({ type: "JOIN", playerId });
  engine.dispatch({ type: "START", playerId: playerIds[0] });
  // マスクし直すためのエンジン（決定化した局面を読み込むだけ）
  const remask = new UniversalEngine(def.ruleset, { ...seed, players: playerIds, playerIds });

  for (let step = 0; step < maxSteps && engine.getState().status === "PLAYING"; step++) {
    for (const viewer of playerIds) {
      if (!engine.hasHiddenInformationFor(viewer)) continue;
      const masked = engine.getMaskedState(viewer);
      const at = `step ${step}, ${viewer}`;
      let determinized;
      try {
        determinized = determinizer.determinize(structuredClone(masked), viewer, rng);
      } catch (err) {
        return `${at}: determinize() threw: ${errorText(err)}`;
      }
      const real = engine.getLegalActions(viewer);
      let legal: BaseGameAction[];
      try {
        legal = def.ruleset.getLegalActions(determinized, viewer);
      } catch (err) {
        return `${at}: getLegalActions() threw on the determinized state: ${errorText(err)}`;
      }
      if (JSON.stringify(legalKeys(legal)) !== JSON.stringify(legalKeys(real))) {
        return (
          `${at}: the legal moves differ from the real position on the determinized state ` +
          "(the determinizer must not change what this player can see)"
        );
      }
      remask.loadState(determinized);
      const again = remask.getMaskedState(viewer);
      const strip = (s: unknown) => {
        const { version: _v, hash: _h, ...rest } = s as Record<string, unknown>;
        return JSON.stringify(rest);
      };
      if (strip(again) !== strip(masked)) {
        return (
          `${at}: masking the determinized state for this player does not give back what they saw ` +
          "(wrap the filled-in hidden parts in createSecret() with the same visibleTo, and keep the visible values)"
        );
      }
      for (const action of real) {
        try {
          def.ruleset.reduce(structuredClone(determinized), action, rng);
        } catch (err) {
          return `${at}: reduce(${JSON.stringify(clientShape(action))}) threw on the determinized state: ${errorText(err)}`;
        }
      }
    }
    // 本物の局面を 1 手進める
    const actor = (engine.getState().activePlayers ?? []).find(
      (id) => engine.getLegalActions(id).length > 0,
    );
    if (!actor) break;
    const actions = engine.getLegalActions(actor);
    engine.dispatch(actions[Math.floor(rng.nextFloat() * actions.length)]!, { builtin: false });
  }
  return undefined;
}

/** Math.random を呼ぶと例外にする（呼ばれた回数も数える）。戻り値で元に戻す */
function forbidMathRandom(): { calls: () => number; restore: () => void } {
  const original = Math.random;
  let calls = 0;
  Math.random = () => {
    calls++;
    throw new Error("Math.random is not allowed in rules (use the IGameRNG passed to reduce)");
  };
  return { calls: () => calls, restore: () => (Math.random = original) };
}

/**
 * 作者への知らせ。隠し情報（全員には見えない Secret）があるのに決定化（GameDefinition.determinizer）が無いと、
 * 探索系の AI（MCTS / Minimax）とヒントは見えない情報を覗かずに読む手段が無く、合法手からランダムに指す
 */
function notesFor(def: AnyGameDefinition, visibility: VisibilityReport): ConformanceNote[] {
  const hidden = visibility.secret.filter((s) => s.audience.some((a) => a !== "everyone"));
  if (hidden.length === 0 || def.determinizer) return [];
  return [
    {
      code: "NO_DETERMINIZER",
      message:
        `This game has hidden information (${hidden.map((s) => s.path).join(", ")}) but no determinizer: ` +
        "the search AIs (MCTS / Minimax) and hints play random legal moves while information is hidden. " +
        "Add GameDefinition.determinizer to let them search.",
    },
  ];
}

/**
 * 席の確認。minPlayers〜maxPlayers のどの人数でも、全員が着席できる席をルールセットが作るか。
 * ホストのカスタムマッチと同じ書き方（playersConfig の長さ）だけで人数を伝え、`players` / `playerIds` のような
 * 先回りの手掛かりは渡さない（解析・学習・テストの道具も同じ書き方で人数を伝える）。
 * playersConfig を読まないゲームは、席の数を決める整数の作成時オプション（例 seats）があれば、それで足りればよい。
 */
function checkSeats(
  def: AnyGameDefinition,
  seed: { clientSeed: string; serverSeed: string },
): string | undefined {
  const seatsFor = (count: number, extra: Record<string, unknown> = {}) => {
    const state = new UniversalEngine(def.ruleset, {
      ...seed,
      ...withSeatCount({}, count),
      ...extra,
    }).getState();
    return seatCountOf(state);
  };
  const first = Math.max(1, def.minPlayers);
  const last = Math.min(Math.max(first, def.maxPlayers), 64);
  for (let count = first; count <= last; count++) {
    const seats = seatsFor(count);
    // 席の概念が無いゲーム（パズルなど）は対象外
    if (seats === undefined || seats >= count) continue;
    const viaOption = Object.entries(def.createOptions ?? {}).some(([key, validate]) => {
      const field = validate.field;
      if (field?.kind !== "integer" || field.min > count || field.max < count) return false;
      return (seatsFor(count, { [key]: count }) ?? 0) >= count;
    });
    if (!viaOption) {
      return (
        `${count} players: the ruleset created ${seats} seat(s). ` +
        "Size the seats from options.playersConfig.length (the host's custom match passes one entry per seat), " +
        "or give the game an integer createOption that sets the seat count"
      );
    }
  }
  return undefined;
}

/** ゲーム 1 つの適合性テスト。同期的に走る（呼び出し側が Worker と制限時間で守る） */
export function runGameConformance(
  def: AnyGameDefinition,
  options: ConformanceOptions = {},
): ConformanceReport {
  const maxSteps = options.maxSteps ?? 60;
  const seeds = options.seeds ?? DEFAULT_SEEDS;
  const checks: ConformanceCheck[] = [];
  const add = (name: string, detail?: string) => checks.push({ name, ok: !detail, detail });

  add("actionSchema", def.ruleset.actionSchema ? undefined : "The ruleset has no actionSchema");

  const counts = [...new Set([Math.max(1, def.minPlayers), Math.max(1, def.maxPlayers)])];
  const guard = forbidMathRandom();
  const visibility = new VisibilityCollector();
  let playoutError: string | undefined;
  let determinismError: string | undefined;
  let schemaError: string | undefined;
  let maskError: string | undefined;
  let startError: string | undefined;
  let finishedResultError: string | undefined;
  let scoresError: string | undefined;
  let returnedScores = false;
  try {
    for (const count of counts) {
      for (const seed of seeds) {
        const label = `${count} players, ${seed.clientSeed}`;
        let first: PlayoutResult;
        let second: PlayoutResult;
        try {
          first = playout(def, count, seed, maxSteps, visibility);
          second = playout(def, count, seed, maxSteps);
        } catch (err) {
          playoutError ??= `${label}: ${errorText(err)}`;
          continue;
        }
        if (JSON.stringify(first.hashes) !== JSON.stringify(second.hashes)) {
          determinismError ??= `${label}: the same seed produced different states`;
        }
        if (first.schemaFailure) schemaError ??= `${label}: ${first.schemaFailure}`;
        if (first.maskFailure) maskError ??= `${label}: ${first.maskFailure}`;
        if (first.finishedResultFailure) {
          finishedResultError ??=
            `${label}: checkWinCondition() returned isFinished: false for the finished state ` +
            "(decide from the state only; do not return 'not finished' because status is FINISHED — " +
            "results and ratings are read from the finished state)";
        }
        if (first.returnedScores) returnedScores = true;
        if (first.scoresFailure) scoresError ??= `${label}: ${first.scoresFailure}`;
        if (first.startFailure) {
          startError ??=
            `${count} players joined and START was refused, so the game never starts ` +
            "(the server starts a room once GameDefinition.minPlayers have joined; " +
            "for defineFlowRuleset, make its minPlayers match)";
        }
      }
    }
  } finally {
    guard.restore();
  }

  add("start", startError);
  let seatsError: string | undefined;
  try {
    seatsError = checkSeats(def, seeds[0] ?? DEFAULT_SEEDS[0]!);
  } catch (err) {
    seatsError = errorText(err);
  }
  add("seats", seatsError);
  add("playout", playoutError);
  add("determinism", determinismError);
  add(
    "noMathRandom",
    guard.calls() > 0 ? `Math.random was called ${guard.calls()} time(s)` : undefined,
  );
  add("legalActionsMatchSchema", def.ruleset.actionSchema ? schemaError : undefined);
  add("masking", maskError);
  add("finishedResult", finishedResultError);
  // 利得は、返すゲームだけ確かめる（返さないゲームには項目を出さない。範囲だけ書いて返さないのも確かめる）
  if (returnedScores || def.ruleset.scoreRange) {
    add(
      "scores",
      scoresError ??
        (returnedScores
          ? undefined
          : isValidScoreRange(def.ruleset.scoreRange)
            ? undefined
            : "scoreRange must be { min, max } with min < max"),
    );
  }
  let defaultsError: string | undefined;
  try {
    defaultsError = checkCreateOptionDefaults(def, seeds[0] ?? DEFAULT_SEEDS[0]!);
  } catch (err) {
    defaultsError = errorText(err);
  }
  add("createOptionDefaults", defaultsError);
  // 決定化は、あるゲームだけ確かめる（無いゲームには項目を出さない）
  if (def.determinizer) {
    let determinizerError: string | undefined;
    try {
      determinizerError = checkDeterminizer(def, seeds[0] ?? DEFAULT_SEEDS[0]!, 30);
    } catch (err) {
      determinizerError = errorText(err);
    }
    add("determinizer", determinizerError);
  }
  // 文言は拡張機能（画面の定義を持つもの）だけ確かめる（ルールだけの定義には項目を出さない）
  const messages = (def as { ui?: { messages?: Record<string, unknown> } }).ui?.messages;
  if (messages) {
    const problems = checkMessageSyntax(messages);
    add(
      "messageSyntax",
      problems.length > 0
        ? `${problems.slice(0, 5).join("; ")} — these texts are read by vue-i18n (board texts, name, description): ` +
            "write {'@'} / {'{'} / {'}'} / {'|'} for a literal character"
        : undefined,
    );
  }

  const report = visibility.report();
  return {
    type: def.type,
    ok: checks.every((c) => c.ok),
    checks,
    visibility: report,
    notes: notesFor(def, report),
  };
}
