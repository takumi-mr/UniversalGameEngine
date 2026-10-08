// packages/extension-builder/playground/help/PgHelpMarkdown.ts
//
// ヘルプの本文（Markdown のサブセット。@engine/sdk/ui/helpMarkdown）を描く。ホストの HelpMarkdown.ts と同じく
// 構文木から要素を組み立て、HTML は解釈しない。`::board <id>` は図解、`[[id]]` は用語へのリンク
// （マウスを載せると意味、クリックで term を発行）。参照先が無いものは赤く出して、作者が気づけるようにする。
import { computed, defineComponent, h, type PropType, type VNodeChild } from "vue";
import type { AnyGameExtension } from "@engine/sdk/ui";
import {
  helpInlineText,
  parseHelpMarkdown,
  type HelpBlock,
  type HelpInline,
} from "@engine/sdk/ui/helpMarkdown";
import PgHelpDiagram from "@engine/extension-builder/playground/help/PgHelpDiagram.vue";
import type { HelpText } from "@engine/extension-builder/playground/help/helpText";

export default defineComponent({
  name: "PgHelpMarkdown",
  props: {
    source: { type: String, required: true },
    ext: { type: Object as PropType<AnyGameExtension>, required: true },
    help: { type: Object as PropType<HelpText>, required: true },
  },
  emits: {
    term: (id: string) => typeof id === "string",
  },
  setup(props, { emit }) {
    const blocks = computed(() => parseHelpMarkdown(props.source));
    const terms = computed(() => new Map(props.help.glossary().map((e) => [e.id, e])));

    const missing = (label: string) => h("span", { class: "pg-help-missing" }, label);

    const inline = (nodes: HelpInline[]): VNodeChild[] =>
      nodes.map((n) => {
        switch (n.type) {
          case "text":
            return n.text;
          case "br":
            return h("br");
          case "strong":
            return h("strong", inline(n.children));
          case "em":
            return h("em", inline(n.children));
          case "code":
            return h("code", n.text);
          case "link":
            return h(
              "a",
              { href: n.href, target: "_blank", rel: "noopener noreferrer" },
              inline(n.children),
            );
          case "image":
            return h("img", { src: n.src, alt: n.alt, class: "pg-help-image" });
          case "term": {
            const entry = terms.value.get(n.id);
            const label = n.label ?? entry?.term ?? n.id;
            if (!entry) return missing(`[[${n.id}]]`);
            const summary = helpInlineText(
              parseHelpMarkdown(entry.body).flatMap((b) =>
                b.type === "paragraph" ? b.children : [],
              ),
            );
            return h(
              "a",
              {
                class: "pg-help-term",
                title: `${entry.term}: ${summary}`,
                role: "button",
                onClick: () => emit("term", n.id),
              },
              label,
            );
          }
        }
      });

    const block = (b: HelpBlock): VNodeChild => {
      switch (b.type) {
        case "heading":
          return h(`h${Math.min(6, b.level + 2)}`, inline(b.children));
        case "paragraph":
          return h("p", inline(b.children));
        case "list":
          return h(
            b.ordered ? "ol" : "ul",
            { start: b.ordered && b.start !== 1 ? b.start : undefined },
            b.items.map((item) => h("li", inline(item))),
          );
        case "quote":
          return h("div", { class: "pg-help-tip" }, ["💡 ", ...inline(b.children)]);
        case "table":
          return h("table", { class: "pg-help-table" }, [
            h("thead", [
              h(
                "tr",
                b.header.map((c) => h("th", inline(c))),
              ),
            ]),
            h(
              "tbody",
              b.rows.map((r) =>
                h(
                  "tr",
                  r.map((c) => h("td", inline(c))),
                ),
              ),
            ),
          ]);
        case "board":
          return h(PgHelpDiagram, { ext: props.ext, diagramId: b.id });
        case "rule":
          return h("hr");
      }
    };

    return () => h("div", { class: "pg-help-markdown" }, blocks.value.map(block));
  },
});
