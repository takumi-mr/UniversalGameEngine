// packages/shared/__tests__/conformance/messageSyntax.test.ts
//
// インストール済みの全ゲームの文言のうち、ホストが vue-i18n の t で読むもの（盤面の文言・名前・説明・解析の指標）が
// vue-i18n の構文として正しいかを検査する（conformance/messageSyntax.ts。`@` や `{}` を文字として書くと表示で例外になる）。
import { describe, expect, it } from "bun:test";
import { listCurrentExtensions } from "@engine/extension-host";
import { checkMessageSyntax } from "@engine/shared/conformance/messageSyntax";

describe("Game messages (vue-i18n syntax)", () => {
  for (const ext of listCurrentExtensions()) {
    it(`${ext.type}: vue-i18n が読む文言を書ける`, () => {
      expect(checkMessageSyntax(ext.ui?.messages ?? {})).toEqual([]);
    });
  }
});
