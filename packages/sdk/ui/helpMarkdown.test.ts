import { describe, expect, it } from "bun:test";
import {
  collectHelpReferences,
  helpInlineText,
  parseHelpInline,
  parseHelpMarkdown,
} from "@engine/sdk/ui/helpMarkdown";

describe("parseHelpMarkdown", () => {
  it("段落の中の改行を保ち、空行で段落を分ける", () => {
    expect(parseHelpMarkdown("一行目\n二行目\n\n次の段落")).toEqual([
      {
        type: "paragraph",
        children: [
          { type: "text", text: "一行目" },
          { type: "br" },
          { type: "text", text: "二行目" },
        ],
      },
      { type: "paragraph", children: [{ type: "text", text: "次の段落" }] },
    ]);
  });

  it("見出し・箇条書き・番号つき・補足・区切り線・図解を分ける", () => {
    const blocks = parseHelpMarkdown(
      "## 見出し\n- a\n- b\n3. c\n4. d\n> ヒント\n---\n::board opening",
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "list",
      "list",
      "quote",
      "rule",
      "board",
    ]);
    expect(blocks[1]).toMatchObject({ ordered: false, items: [[{ text: "a" }], [{ text: "b" }]] });
    expect(blocks[2]).toMatchObject({ ordered: true, start: 3 });
    expect(blocks[5]).toEqual({ type: "board", id: "opening" });
  });

  it("表を読む（区切り行が無ければ表にしない）", () => {
    const [table] = parseHelpMarkdown("| 役 | 点 |\n|---|---|\n| **ペア** | 1 |");
    expect(table).toMatchObject({
      type: "table",
      header: [[{ text: "役" }], [{ text: "点" }]],
      rows: [[[{ type: "strong", children: [{ text: "ペア" }] }], [{ text: "1" }]]],
    });
    expect(parseHelpMarkdown("| a | b |")[0]!.type).toBe("paragraph");
  });

  it("既存のルール文（【】・絵文字・番号）はそのまま文字として出る", () => {
    const src = "1. 【成り】 相手の陣地に入ると…\n2. 【持ち駒】 とった駒は…";
    const [list] = parseHelpMarkdown(src);
    expect(list).toMatchObject({ type: "list", ordered: true });
  });
});

describe("parseHelpInline", () => {
  it("太字・強調・コード・用語・リンク・エスケープ", () => {
    expect(parseHelpInline("**強** *弱* `x` [[fork]] [[reach|リーチ]] \\*そのまま\\*")).toEqual([
      { type: "strong", children: [{ type: "text", text: "強" }] },
      { type: "text", text: " " },
      { type: "em", children: [{ type: "text", text: "弱" }] },
      { type: "text", text: " " },
      { type: "code", text: "x" },
      { type: "text", text: " " },
      { type: "term", id: "fork" },
      { type: "text", text: " " },
      { type: "term", id: "reach", label: "リーチ" },
      { type: "text", text: " *そのまま*" },
    ]);
  });

  it("http(s) 以外のリンク・安全でない画像は文字にする", () => {
    expect(parseHelpInline("[x](javascript:void)")).toEqual([{ type: "text", text: "x" }]);
    expect(parseHelpInline("[x](https://example.com)")).toEqual([
      { type: "link", href: "https://example.com", children: [{ type: "text", text: "x" }] },
    ]);
    expect(parseHelpInline("![図](http://example.com/a.png)")).toEqual([
      { type: "text", text: "図" },
    ]);
    expect(parseHelpInline("![図](/images/a.png)")).toEqual([
      { type: "image", src: "/images/a.png", alt: "図" },
    ]);
  });

  it("かけ算の * のように閉じない記号は文字のまま", () => {
    expect(helpInlineText(parseHelpInline("3 * 3 のマス"))).toBe("3 * 3 のマス");
  });
});

describe("collectHelpReferences", () => {
  it("図解と用語の参照を集める", () => {
    const refs = collectHelpReferences(
      parseHelpMarkdown("::board a\n- **[[x]]**\n| [[y]] |\n|---|\n| [[z|Z]] |"),
    );
    expect(refs).toEqual({ boards: ["a"], terms: ["x", "y", "z"] });
  });
});
