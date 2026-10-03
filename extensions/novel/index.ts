import { defineGameExtension, type AnyGameExtension, vueBoard } from "@engine/sdk/ui/GameUI";
import { NovelRuleset } from "@engine/ext-novel/rules/NovelRuleset";
import ja from "@engine/ext-novel/locales/ja.json";
import en from "@engine/ext-novel/locales/en.json";

const novelExtension = defineGameExtension({
  type: "novel",
  version: "1.0.1",
  name: "回路のゆりかご - EVE Protocol -",
  ruleset: NovelRuleset,
  minPlayers: 1,
  maxPlayers: 1,
  description: ja.novel.description,
  emoji: "🧠",
  rules: ja.novel.rules,
  ui: {
    category: "Puzzles",
    board: vueBoard(() => import("@engine/ext-novel/ui/NovelBoard.vue")),
    messages: { ja: ja.novel, en: en.novel },
    sound: () => import("@engine/ext-novel/sound"),
  },
});

export default [novelExtension as unknown as AnyGameExtension] satisfies AnyGameExtension[];
