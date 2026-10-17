// リプレイの解析（局面ごとの AI 評価）の状態と取得。複数の評価器（内蔵 AI / 評価を受け付けている登録済みボット）を
// 同時に選び、評価器ごとに並列でサーバーへ依頼して、結果を評価器ごとに覚える。
// - 評価器を外しても結果は捨てない（また選べばそのまま出る）。記録が変わったら全部捨てる
// - 主の評価器（primary）: 疑問手の判定・グラフの点と棒・候補手の並び順に使う。選んだ評価器のどれか
import { computed, ref, shallowRef, watch, type Ref } from "vue";
import { useI18n } from "vue-i18n";
import type { BaseGameAction } from "@engine/sdk";
import type { ReplayNode } from "@engine/shared/replay/ReplayTree";
import {
  MAX_EVALUATORS,
  reviewLine,
  type MoveReview,
  type PositionRequest,
  type PositionResult,
} from "@/components/replay/analysis";
import { API_BASE_URL } from "@/config";
import { useAuthStore } from "@/store/auth";
import { useBotStore, type BotView } from "@/store/bots";

type LineNode = Pick<ReplayNode<never, BaseGameAction>, "id" | "action">;

/** 評価器ごとの進み具合 */
export interface EvaluatorStatus {
  running: boolean;
  done: number;
  total: number;
  /** 最後の解析で出た問題（文言のキー replay.analysis.<notice>） */
  notice:
    | ""
    | "rateLimited"
    | "failed"
    | "evaluatorUnavailable"
    | "evaluatorFailed"
    | "unsupported";
}

export interface EvaluatorOption {
  key: string;
  label: string;
}

const ANALYZE_CHUNK = 16;
const idle = (): EvaluatorStatus => ({ running: false, done: 0, total: 0, notice: "" });

export function useReplayAnalysis(options: {
  recordId: () => string | undefined;
  gameType: () => string;
  /** 表示中の線（根から終点まで） */
  line: Ref<LineNode[]>;
  /** 局面のノードから、サーバーへ渡す局面の表し方 */
  positionOfNode: (nodeId: string) => PositionRequest;
}) {
  const { t } = useI18n();

  const evaluatorBots = ref<BotView[]>([]);
  /** 選べる評価器（内蔵 AI + 評価を受け付けているオンラインのボット） */
  const available = computed<EvaluatorOption[]>(() => [
    { key: "builtin", label: t("replay.analysis.builtin") },
    ...evaluatorBots.value.map((b) => ({ key: `bot:${b.id}`, label: b.name })),
  ]);
  const labelOf = (key: string) =>
    available.value.find((o) => o.key === key)?.label ?? key.replace(/^bot:/, "");

  /** 選んだ評価器（並び順 = 色の順。最大 MAX_EVALUATORS） */
  const selected = ref<string[]>(["builtin"]);
  const primaryChoice = ref("builtin");
  const primary = computed(() =>
    selected.value.includes(primaryChoice.value) ? primaryChoice.value : (selected.value[0] ?? ""),
  );

  /** 評価器 → (ノード → 結果) */
  const results = shallowRef(new Map<string, Map<string, PositionResult>>());
  const status = ref<Record<string, EvaluatorStatus>>({});
  let generation = 0;

  const resultsOf = (evaluator: string) => results.value.get(evaluator) ?? new Map();
  const analyzing = computed(() => selected.value.some((k) => status.value[k]?.running));

  function toggle(key: string): void {
    if (selected.value.includes(key)) {
      // 最後の 1 つは外さない
      if (selected.value.length > 1) selected.value = selected.value.filter((k) => k !== key);
    } else if (selected.value.length < MAX_EVALUATORS) {
      selected.value = [...selected.value, key];
    }
  }

  /** 評価器に選べるボット（このゲームに対応し、評価を受け付けて待ち受けているもの） */
  async function loadEvaluatorBots(): Promise<void> {
    if (!options.recordId()) return;
    try {
      const bots = await useBotStore().fetchAvailable(options.gameType());
      evaluatorBots.value = bots.filter((b) => b.online && b.evaluator);
    } catch {
      evaluatorBots.value = [];
    }
    // いなくなったボットは選択から外す（結果は残す）
    const keys = new Set(available.value.map((o) => o.key));
    const kept = selected.value.filter((k) => keys.has(k));
    selected.value = kept.length > 0 ? kept : ["builtin"];
  }

  function setStatus(key: string, patch: Partial<EvaluatorStatus>): void {
    status.value = { ...status.value, [key]: { ...(status.value[key] ?? idle()), ...patch } };
  }

  /** 1 つの評価器で、表示中の線のまだ解析していない局面を 16 局面ずつ解析する */
  async function runOne(evaluator: string, gen: number): Promise<void> {
    const recordId = options.recordId();
    if (!recordId || status.value[evaluator]?.running) return;
    const known = resultsOf(evaluator);
    const targets = options.line.value.slice(0, -1).filter((n) => !known.has(n.id));
    setStatus(evaluator, { running: true, done: 0, total: targets.length, notice: "" });
    let notice: EvaluatorStatus["notice"] = "";
    try {
      for (let i = 0; i < targets.length; i += ANALYZE_CHUNK) {
        const chunk = targets.slice(i, i + ANALYZE_CHUNK);
        const response = await fetch(`${API_BASE_URL}/replays/${recordId}/analyze`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${useAuthStore().token ?? ""}`,
          },
          body: JSON.stringify({
            positions: chunk.map((n) => options.positionOfNode(n.id)),
            evaluator,
          }),
        });
        if (gen !== generation) return;
        if (!response.ok) {
          notice =
            response.status === 429
              ? "rateLimited"
              : response.status === 409 && evaluator !== "builtin"
                ? "evaluatorUnavailable"
                : "failed";
          // 評価器のボットが落ちた・外れたかもしれないので選択肢を取り直す
          if (response.status === 409) void loadEvaluatorBots();
          return;
        }
        const body: { results: (PositionResult | { ok: false; code?: string })[] } =
          await response.json();
        if (gen !== generation) return;
        const map = new Map(resultsOf(evaluator));
        let failed = false;
        chunk.forEach((n, k) => {
          const r = body.results[k];
          // 評価器が答えなかった局面は覚えない（もう一度押せば解析し直す）
          if (r && r.ok) map.set(n.id, r);
          else if (r && "code" in r && r.code === "EVALUATOR_FAILED") failed = true;
        });
        results.value = new Map(results.value).set(evaluator, map);
        setStatus(evaluator, { done: (status.value[evaluator]?.done ?? 0) + chunk.length });
        if (failed) {
          notice = "evaluatorFailed";
          return;
        }
      }
      const map = resultsOf(evaluator);
      const unsupported = targets.some((n) => {
        const r = map.get(n.id);
        return r !== undefined && r.ok && !r.terminal && !r.supported;
      });
      if (unsupported) notice = "unsupported";
    } catch {
      if (gen === generation) notice = "failed";
    } finally {
      if (gen === generation) setStatus(evaluator, { running: false, notice });
    }
  }

  /** 選んだ評価器をすべて並列に走らせる */
  async function run(): Promise<void> {
    const gen = generation;
    await Promise.all(selected.value.map((k) => runOne(k, gen)));
  }

  /** 結果を全部捨てる（記録が変わったとき） */
  function reset(): void {
    generation++;
    results.value = new Map();
    status.value = {};
  }

  /** 評価器ごとの線の評価のまとめ */
  const reviewsBy = computed(() => {
    const out = new Map<string, MoveReview[]>();
    for (const key of selected.value) out.set(key, reviewLine(options.line.value, resultsOf(key)));
    return out;
  });

  // 記録が切り替わったら（recordId が変わったら）評価器の選択肢を取り直す
  watch(options.recordId, () => void loadEvaluatorBots());

  return {
    available,
    labelOf,
    selected,
    primary,
    primaryChoice,
    status,
    analyzing,
    reviewsBy,
    resultsOf,
    toggle,
    run,
    reset,
    loadEvaluatorBots,
  };
}
