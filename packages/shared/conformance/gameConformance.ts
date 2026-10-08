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
// あわせて、状態のどの項目が誰に見えるか（visibility.ts）と、作者への知らせ（notes。決定化が無い等）を
// 報告に載せる（どちらも失敗にはしない）
import { applyCreateOptionsSchema, type AnyGameDefinition, type BaseGameAction } from "@engine/sdk";
import { UniversalEngine } from "@engine/shared/UniversalEngine";
import { deepFreeze } from "@engine/shared/utils/freeze";
import { VisibilityCollector, type VisibilityReport } from "@engine/shared/conformance/visibility";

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
  add("playout", playoutError);
  add("determinism", determinismError);
  add(
    "noMathRandom",
    guard.calls() > 0 ? `Math.random was called ${guard.calls()} time(s)` : undefined,
  );
  add("legalActionsMatchSchema", def.ruleset.actionSchema ? schemaError : undefined);
  add("masking", maskError);
  let defaultsError: string | undefined;
  try {
    defaultsError = checkCreateOptionDefaults(def, seeds[0] ?? DEFAULT_SEEDS[0]!);
  } catch (err) {
    defaultsError = errorText(err);
  }
  add("createOptionDefaults", defaultsError);

  const report = visibility.report();
  return {
    type: def.type,
    ok: checks.every((c) => c.ok),
    checks,
    visibility: report,
    notes: notesFor(def, report),
  };
}
