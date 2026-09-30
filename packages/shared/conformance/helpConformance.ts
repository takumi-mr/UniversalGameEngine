// packages/shared/conformance/helpConformance.ts
//
// ゲームのヘルプ（ui.messages の文言と ui.help。契約は @engine/sdk/ui/help）の検査。
// 組み込みのゲームは __tests__/conformance/help.test.ts が、作者の手元では `uge-ext check` が使う。
//
// 確認すること:
// - フォールバックの en の文言がある。ほかのロケールと章・用語・チュートリアルの項目がそろっている
// - 本文の Markdown が参照する図解（::board）・用語（[[id]]）がある。章のアイコンが実在する章を指す
// - 図解・チュートリアルの局面を作れて、閲覧者視点でマスクでき、ヒントの手がその局面で合法
// - チュートリアルの手を求めるステップには、ルール上も合法で expect を満たす手があり、応手も通る
//   （= 最後まで通して遊べる）
import type { AnyGameExtension, GameMessages } from "@engine/sdk/ui/GameUI";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import { collectHelpReferences, parseHelpMarkdown } from "@engine/sdk/ui/helpMarkdown";
import { buildHelpScene, TutorialRunner } from "@engine/shared/help/helpScenes";
import type {
  ConformanceCheck,
  ConformanceReport,
} from "@engine/shared/conformance/gameConformance";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** 1 つのロケールの文言のうち、ヘルプに関わるもの */
interface HelpTexts {
  /** 章のキー → 本文 */
  tabs: Record<string, string>;
  /** 用語 id → 本文 */
  glossary: Record<string, string>;
  /** チュートリアル id → ステップ id → 本文（title / intro / done も含む） */
  tutorials: Record<string, Record<string, string>>;
  roomRules: Record<string, string>;
}

function helpTexts(messages: GameMessages): HelpTexts {
  const tabs: Record<string, string> = {};
  if (isRecord(messages.tabs)) {
    for (const [k, v] of Object.entries(messages.tabs)) {
      tabs[k] = isRecord(v) && typeof v.content === "string" ? v.content : "";
    }
  }
  const glossary: Record<string, string> = {};
  if (isRecord(messages.glossary)) {
    for (const [k, v] of Object.entries(messages.glossary)) {
      glossary[k] =
        isRecord(v) && typeof v.body === "string" && typeof v.term === "string" ? v.body : "";
    }
  }
  const tutorials: Record<string, Record<string, string>> = {};
  if (isRecord(messages.tutorials)) {
    for (const [k, v] of Object.entries(messages.tutorials)) {
      const texts: Record<string, string> = {};
      if (isRecord(v)) {
        for (const key of ["title", "intro", "done"]) {
          if (typeof v[key] === "string") texts[`:${key}`] = v[key];
        }
        if (isRecord(v.steps)) {
          for (const [s, t] of Object.entries(v.steps)) if (typeof t === "string") texts[s] = t;
        }
      }
      tutorials[k] = texts;
    }
  }
  const roomRules: Record<string, string> = {};
  if (isRecord(messages.roomRules)) {
    for (const [k, v] of Object.entries(messages.roomRules)) {
      if (typeof v === "string") roomRules[k] = v;
    }
  }
  return { tabs, glossary, tutorials, roomRules };
}

const missing = (want: Iterable<string>, have: object) =>
  [...want].filter((k) => !Object.prototype.hasOwnProperty.call(have, k));

function checkMessages(ext: AnyGameExtension, checks: ConformanceCheck[]): void {
  const messages = ext.ui?.messages ?? {};
  const help = ext.ui?.help;
  const locales = Object.keys(messages);
  if (locales.length === 0) return;

  const en = messages.en;
  checks.push({
    name: "help: en messages",
    ok: !!en,
    detail: en ? undefined : "ui.messages.en is missing (the host falls back to en)",
  });
  if (!en) return;

  const base = helpTexts(en);
  const problems: string[] = [];
  for (const locale of locales) {
    const texts = helpTexts(messages[locale]!);
    const where = (path: string) => `${locale}: ${path}`;
    if (locale !== "en") {
      for (const k of missing(Object.keys(base.tabs), texts.tabs))
        problems.push(where(`tabs.${k}`));
      for (const k of missing(Object.keys(base.glossary), texts.glossary)) {
        problems.push(where(`glossary.${k}`));
      }
      for (const k of missing(Object.keys(base.roomRules), texts.roomRules)) {
        problems.push(where(`roomRules.${k}`));
      }
      // 逆向き（このロケールにだけあって en に無い）はフォールバックできない
      for (const k of missing(Object.keys(texts.tabs), base.tabs)) problems.push(`en: tabs.${k}`);
      for (const k of missing(Object.keys(texts.glossary), base.glossary)) {
        problems.push(`en: glossary.${k}`);
      }
      for (const k of missing(Object.keys(texts.roomRules), base.roomRules)) {
        problems.push(`en: roomRules.${k}`);
      }
    }
    for (const [id, tutorial] of Object.entries(help?.tutorials ?? {})) {
      const t = texts.tutorials[id];
      if (!t) {
        problems.push(where(`tutorials.${id}`));
        continue;
      }
      if (!t[":title"]) problems.push(where(`tutorials.${id}.title`));
      for (const step of tutorial.steps) {
        if (!t[step.id]) problems.push(where(`tutorials.${id}.steps.${step.id}`));
      }
    }
    // 本文が参照する図解・用語
    const bodies = [
      ...Object.entries(texts.tabs).map(([k, v]) => [`tabs.${k}`, v] as const),
      ...Object.entries(texts.glossary).map(([k, v]) => [`glossary.${k}`, v] as const),
      ...Object.entries(texts.roomRules).map(([k, v]) => [`roomRules.${k}`, v] as const),
      ...Object.entries(texts.tutorials).flatMap(([id, t]) =>
        Object.entries(t).map(([s, v]) => [`tutorials.${id}.${s}`, v] as const),
      ),
    ];
    for (const [path, body] of bodies) {
      const refs = collectHelpReferences(parseHelpMarkdown(body));
      for (const b of refs.boards) {
        if (!help?.diagrams?.[b])
          problems.push(where(`${path}: ::board ${b} (no ui.help.diagrams.${b})`));
      }
      for (const term of refs.terms) {
        if (!(term in texts.glossary))
          problems.push(where(`${path}: [[${term}]] (no glossary.${term})`));
      }
    }
  }
  for (const key of Object.keys(help?.icons ?? {})) {
    if (!(key in base.tabs)) problems.push(`ui.help.icons.${key} (no tabs.${key})`);
  }
  checks.push({
    name: "help: messages are complete and references resolve",
    ok: problems.length === 0,
    detail: problems.length ? `missing: ${problems.slice(0, 8).join(", ")}` : undefined,
  });
}

function checkHint(
  ext: AnyGameExtension,
  state: BaseGameState,
  hint: BaseGameAction | undefined,
  viewer: string,
): string | undefined {
  if (!hint) return undefined;
  const action = { ...hint, playerId: hint.playerId ?? viewer };
  return ext.ruleset.isValidAction(state, action)
    ? undefined
    : `hint ${JSON.stringify(hint)} is not legal`;
}

function checkScenes(ext: AnyGameExtension, checks: ConformanceCheck[]): void {
  const help = ext.ui?.help;
  if (help?.roomRules) {
    // 開始した局面（閲覧者視点でマスク済み。対局画面と同じ条件）から作れて、全ロケールに文言がある
    let detail: string | undefined;
    try {
      const view = buildHelpScene(ext, { setup: (ctx) => ctx.start() }).view();
      const keys = help.roomRules(view).map((r) => r.key);
      const problems = Object.entries(ext.ui?.messages ?? {}).flatMap(([locale, m]) =>
        missing(keys, helpTexts(m).roomRules).map((k) => `${locale}: roomRules.${k}`),
      );
      if (problems.length) detail = `missing: ${problems.join(", ")}`;
    } catch (err) {
      detail = errorText(err);
    }
    checks.push({ name: "help: roomRules", ok: !detail, detail });
  }
  for (const [id, scene] of Object.entries(help?.diagrams ?? {})) {
    let detail: string | undefined;
    try {
      const built = buildHelpScene(ext, scene);
      JSON.stringify(built.view());
      detail = checkHint(ext, built.engine.getState(), scene.hint, built.viewer);
    } catch (err) {
      detail = errorText(err);
    }
    checks.push({ name: `help: diagram "${id}"`, ok: !detail, detail });
  }

  for (const [id, tutorial] of Object.entries(help?.tutorials ?? {})) {
    let detail: string | undefined;
    try {
      const runner = new TutorialRunner(ext, tutorial);
      while (!runner.finished && !detail) {
        const step = runner.step!;
        JSON.stringify(runner.view());
        detail = checkHint(ext, runner.state(), step.hint, runner.viewer);
        if (detail) {
          detail = `step "${step.id}": ${detail}`;
          break;
        }
        if (!step.expect) {
          runner.next();
          continue;
        }
        const state = runner.state();
        const move = runner.legalActions().find((a) => step.expect!(a, state));
        if (!move) {
          detail = `step "${step.id}": no legal action satisfies expect`;
          break;
        }
        const result = runner.submit(move);
        if (!result.ok)
          detail = `step "${step.id}": the expected action was rejected (${result.kind})`;
      }
    } catch (err) {
      detail = errorText(err);
    }
    checks.push({ name: `help: tutorial "${id}" can be completed`, ok: !detail, detail });
  }
}

/** ヘルプの検査。ヘルプに関わるものを何も持たないゲームは checks が空 */
export function runHelpConformance(ext: AnyGameExtension): ConformanceReport {
  const checks: ConformanceCheck[] = [];
  checkMessages(ext, checks);
  checkScenes(ext, checks);
  return { type: ext.type, ok: checks.every((c) => c.ok), checks };
}
