import { describe, expect, it } from "bun:test";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import type { BaseGameAction } from "@engine/sdk";
import { listCurrentExtensions } from "@engine/extension-host";
import { runHelpConformance } from "@engine/shared/conformance/helpConformance";

const base = listCurrentExtensions().find((e) => e.type === "tictactoe")!;

/** 三目並べを元に、ヘルプだけを差し替えた拡張機能 */
const withHelp = (ui: Partial<NonNullable<AnyGameExtension["ui"]>>): AnyGameExtension => ({
  ...base,
  ui: { ...base.ui!, ...ui },
});

const failures = (ext: AnyGameExtension) =>
  runHelpConformance(ext)
    .checks.filter((c) => !c.ok)
    .map((c) => `${c.name}: ${c.detail}`);

const place = (index: number) => ({ type: "PLACE", index }) as BaseGameAction;

describe("runHelpConformance", () => {
  it("組み込みの三目並べは通る", () => {
    expect(failures(base)).toEqual([]);
  });

  it("en が無い・ロケールで章がそろわない・参照先が無いと落ちる", () => {
    expect(failures(withHelp({ messages: { ja: { name: "x", description: "y" } } }))).toEqual([
      "help: en messages: ui.messages.en is missing (the host falls back to en)",
    ]);

    const [detail] = failures(
      withHelp({
        messages: {
          en: {
            name: "x",
            description: "y",
            tabs: { a: { label: "A", content: "::board nope\n[[ghost]]" } },
          },
          ja: { name: "x", description: "y", tabs: { b: { label: "B", content: "" } } },
        },
        help: { icons: { zzz: "mdi-x" } },
      }),
    );
    expect(detail).toContain("ja: tabs.a");
    expect(detail).toContain("en: tabs.b");
    expect(detail).toContain("::board nope");
    expect(detail).toContain("[[ghost]]");
    expect(detail).toContain("ui.help.icons.zzz");
  });

  it("合法でないヒント・通して遊べないチュートリアル・文言の無いステップは落ちる", () => {
    const ext = withHelp({
      help: {
        diagrams: {
          bad: {
            setup: (ctx) => {
              const s = ctx.start() as unknown as { board: number[] };
              s.board[0] = 1;
              return s as unknown as ReturnType<typeof ctx.start>;
            },
            hint: place(0),
          },
        },
        tutorials: {
          stuck: { setup: (ctx) => ctx.start(), steps: [{ id: "never", expect: () => false }] },
        },
      },
    });
    const result = failures(ext);
    expect(result.some((f) => f.includes('diagram "bad"') && f.includes("not legal"))).toBe(true);
    expect(
      result.some((f) => f.includes('tutorial "stuck"') && f.includes("no legal action")),
    ).toBe(true);
    expect(result.some((f) => f.includes("tutorials.stuck"))).toBe(true);
  });
});
