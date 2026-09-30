// apps/frontend/src/components/help/HelpMarkdown.ts
//
// ヘルプの本文（Markdown のサブセット。@engine/sdk/ui/helpMarkdown）を描く。
// 構文木から要素を組み立てるので HTML は解釈しない（v-html を使わない）。
// `::board <id>` は図解（HelpDiagram）、`[[id]]` は用語集へのリンク（ツールチップで意味を出し、クリックで term を発行）。
import { computed, defineComponent, h, type PropType, type VNodeChild } from "vue";
import { VIcon, VTooltip } from "vuetify/components";
import {
  helpInlineText,
  parseHelpMarkdown,
  type HelpBlock,
  type HelpInline,
} from "@engine/sdk/ui/helpMarkdown";
import HelpDiagram from "@/components/help/HelpDiagram.vue";
import { useHelpMessages } from "@/help/helpMessages";

export default defineComponent({
  name: "HelpMarkdown",
  props: {
    source: { type: String, required: true },
    gameType: { type: String, required: true },
    /** ルールの版（図解をその版のルールで作る） */
    rulesVersion: { type: String as PropType<string | undefined>, default: undefined },
  },
  emits: {
    term: (id: string) => typeof id === "string",
  },
  setup(props, { emit }) {
    const { glossary } = useHelpMessages();
    const blocks = computed(() => parseHelpMarkdown(props.source));
    const terms = computed(() => new Map(glossary(props.gameType).map((e) => [e.id, e])));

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
            return h("code", { class: "help-code" }, n.text);
          case "link":
            return h(
              "a",
              { href: n.href, target: "_blank", rel: "noopener noreferrer" },
              inline(n.children),
            );
          case "image":
            return h("img", { src: n.src, alt: n.alt, class: "help-image", loading: "lazy" });
          case "term": {
            const entry = terms.value.get(n.id);
            const label = n.label ?? entry?.term ?? n.id;
            if (!entry) return label;
            const summary = helpInlineText(
              parseHelpMarkdown(entry.body).flatMap((b) =>
                b.type === "paragraph" ? b.children : [],
              ),
            );
            return h(
              VTooltip,
              { location: "top", maxWidth: 320, text: `${entry.term}: ${summary}` },
              {
                activator: ({ props: activator }: { props: Record<string, unknown> }) =>
                  h(
                    "a",
                    {
                      ...activator,
                      class: "help-term",
                      role: "button",
                      tabindex: 0,
                      onClick: () => emit("term", n.id),
                      onKeydown: (e: KeyboardEvent) => {
                        if (e.key === "Enter") emit("term", n.id);
                      },
                    },
                    label,
                  ),
              },
            );
          }
        }
      });

    const block = (b: HelpBlock): VNodeChild => {
      switch (b.type) {
        case "heading":
          return h(`h${b.level + 2}`, { class: "help-heading" }, inline(b.children));
        case "paragraph":
          return h("p", { class: "help-paragraph" }, inline(b.children));
        case "list":
          return h(
            b.ordered ? "ol" : "ul",
            { class: "help-list", start: b.ordered && b.start !== 1 ? b.start : undefined },
            b.items.map((item) => h("li", inline(item))),
          );
        case "quote":
          return h("div", { class: "help-tip" }, [
            h(VIcon, { icon: "mdi-lightbulb-on-outline", size: "small", class: "mr-2" }),
            h("div", inline(b.children)),
          ]);
        case "table":
          return h("div", { class: "help-table-wrap" }, [
            h("table", { class: "help-table" }, [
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
            ]),
          ]);
        case "board":
          return h(HelpDiagram, {
            gameType: props.gameType,
            rulesVersion: props.rulesVersion,
            diagramId: b.id,
          });
        case "rule":
          return h("hr", { class: "help-rule" });
      }
    };

    return () => h("div", { class: "help-markdown" }, blocks.value.map(block));
  },
});
