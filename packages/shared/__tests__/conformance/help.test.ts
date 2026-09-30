// packages/shared/__tests__/conformance/help.test.ts
//
// インストール済みの全ゲームのヘルプ（文言と ui.help）を検査する（helpConformance）。
// 文言の抜け（ja にあって en に無い章など）・本文から参照している図解や用語の欠け・
// 通して遊べないチュートリアルがあると落ちる。
import { describe, expect, it } from "bun:test";
import { listCurrentExtensions } from "@engine/extension-host";
import { runHelpConformance } from "@engine/shared/conformance/helpConformance";

describe("Game help", () => {
  for (const ext of listCurrentExtensions()) {
    it(`${ext.type}: ヘルプの文言がそろい、図解・チュートリアルが動く`, () => {
      const report = runHelpConformance(ext);
      const failures = report.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
      expect(failures).toEqual([]);
    });
  }
});
