// packages/sdk/ui/helpMarkdown.ts
//
// ヘルプの本文（ui.messages の tabs.*.content・用語集・チュートリアルの文言）に使う Markdown のサブセット。
// HTML は解釈せず、構文木（ブロックとインライン）を返すだけなので、ホストはそれを要素に組み立てて描く
// （v-html を使わないので、拡張機能の文言からスクリプトが入り込まない）。
//
// ブロック:
//   # 見出し / ## / ###        段落（空行で区切る。段落の中の改行はそのまま改行）
//   - 箇条書き / * 箇条書き     1. 番号つき
//   > 補足（ヒントの囲み）      | 表 | の | 行 |（2 行目に |---|---| の区切り）
//   ---（区切り線）             ::board <id>（ui.help.diagrams の局面を盤面で出す）
// インライン:
//   **太字**  *強調*  `コード`  [[用語 id]] / [[用語 id|表示]]（用語集へのリンク）
//   [文字](https://...)（外部リンク。http(s) だけ）  ![説明](画像の URL。https・data:image・/ から始まるパス）
//   \* のように \ を前に付けると記号をそのまま出す
// このファイルは実行時の依存を持たない（バックエンド・ビルダーからも読む）。

export type HelpInline =
  | { type: "text"; text: string }
  | { type: "strong"; children: HelpInline[] }
  | { type: "em"; children: HelpInline[] }
  | { type: "code"; text: string }
  | { type: "term"; id: string; label?: string }
  | { type: "link"; href: string; children: HelpInline[] }
  | { type: "image"; src: string; alt: string }
  | { type: "br" };

export type HelpBlock =
  | { type: "heading"; level: 1 | 2 | 3; children: HelpInline[] }
  | { type: "paragraph"; children: HelpInline[] }
  | { type: "list"; ordered: boolean; start: number; items: HelpInline[][] }
  | { type: "quote"; children: HelpInline[] }
  | { type: "table"; header: HelpInline[][]; rows: HelpInline[][][] }
  | { type: "board"; id: string }
  | { type: "rule" };

const HEADING = /^(#{1,3})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const ORDERED = /^\s*(\d+)[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const BOARD = /^::board\s+([\w-]+)\s*$/;
const RULE = /^-{3,}\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER = /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/;

/** 外部リンクに使ってよい URL */
export function isSafeHelpLink(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/** 画像に使ってよい URL（外部の https・data URI の画像・ホストの public/ からのパス） */
export function isSafeHelpImage(src: string): boolean {
  return /^https:\/\//i.test(src) || /^data:image\//i.test(src) || /^\/(?!\/)/.test(src);
}

/** 表の 1 行をセルに分ける。`\|` と用語リンク（`[[id|表示]]`）の中の `|` では分けない */
function splitRow(line: string): HelpInline[][] {
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\" && body[i + 1] === "|") {
      // エスケープはインラインの解析（\ の次の文字をそのまま出す）に任せる
      cell += "\\|";
      i++;
    } else if (c === "[" && body[i + 1] === "[") {
      const end = body.indexOf("]]", i);
      const stop = end < 0 ? body.length : end + 2;
      cell += body.slice(i, stop);
      i = stop - 1;
    } else if (c === "|") {
      cells.push(cell);
      cell = "";
    } else {
      cell += c;
    }
  }
  cells.push(cell);
  return cells.map((text) => parseHelpInline(text.trim()));
}

/** 本文をブロックに分ける */
export function parseHelpMarkdown(source: string): HelpBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: HelpBlock[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ type: "paragraph", children: inlineWithBreaks(paragraph) });
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "") {
      flushParagraph();
      i++;
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = trimmed.match(BOARD))) {
      flushParagraph();
      blocks.push({ type: "board", id: m[1] });
      i++;
    } else if (RULE.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: "rule" });
      i++;
    } else if ((m = trimmed.match(HEADING))) {
      flushParagraph();
      blocks.push({
        type: "heading",
        level: m[1].length as 1 | 2 | 3,
        children: parseHelpInline(m[2]),
      });
      i++;
    } else if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      flushParagraph();
      const header = splitRow(line);
      const rows: HelpInline[][][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", header, rows });
    } else if (QUOTE.test(trimmed)) {
      flushParagraph();
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i].trim())) {
        quoted.push(lines[i].trim().match(QUOTE)![1]);
        i++;
      }
      blocks.push({ type: "quote", children: inlineWithBreaks(quoted) });
    } else if (BULLET.test(line) || ORDERED.test(line)) {
      flushParagraph();
      const ordered = !BULLET.test(line);
      const pattern = ordered ? ORDERED : BULLET;
      const start = ordered ? Number(line.match(ORDERED)![1]) : 1;
      const items: HelpInline[][] = [];
      while (i < lines.length && pattern.test(lines[i])) {
        const text = lines[i].match(pattern)!;
        items.push(parseHelpInline(ordered ? text[2] : text[1]));
        i++;
      }
      blocks.push({ type: "list", ordered, start, items });
    } else {
      paragraph.push(trimmed);
      i++;
    }
  }
  flushParagraph();
  return blocks;
}

function inlineWithBreaks(lines: string[]): HelpInline[] {
  return lines.flatMap((l, idx) =>
    idx === 0 ? parseHelpInline(l) : [{ type: "br" } as const, ...parseHelpInline(l)],
  );
}

/** 1 行ぶんのインラインを解析する */
export function parseHelpInline(text: string): HelpInline[] {
  const out: HelpInline[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ type: "text", text: buf });
    buf = "";
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const rest = text.slice(i);
    let m: RegExpMatchArray | null;
    if (c === "\\" && i + 1 < text.length) {
      buf += text[i + 1];
      i += 2;
    } else if ((m = rest.match(/^\[\[([\w-]+)(?:\|([^\]]+))?\]\]/))) {
      flush();
      out.push(m[2] ? { type: "term", id: m[1], label: m[2] } : { type: "term", id: m[1] });
      i += m[0].length;
    } else if ((m = rest.match(/^!\[([^\]]*)\]\(([^)\s]+)\)/))) {
      flush();
      if (isSafeHelpImage(m[2])) out.push({ type: "image", src: m[2], alt: m[1] });
      else out.push({ type: "text", text: m[1] });
      i += m[0].length;
    } else if ((m = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/))) {
      flush();
      const children = parseHelpInline(m[1]);
      if (isSafeHelpLink(m[2])) out.push({ type: "link", href: m[2], children });
      else out.push(...children);
      i += m[0].length;
    } else if ((m = rest.match(/^`([^`]+)`/))) {
      flush();
      out.push({ type: "code", text: m[1] });
      i += m[0].length;
    } else if ((m = rest.match(/^\*\*(.+?)\*\*/))) {
      flush();
      out.push({ type: "strong", children: parseHelpInline(m[1]) });
      i += m[0].length;
    } else if ((m = rest.match(/^\*([^*\s](?:[^*]*[^*\s])?)\*/))) {
      flush();
      out.push({ type: "em", children: parseHelpInline(m[1]) });
      i += m[0].length;
    } else {
      buf += c;
      i++;
    }
  }
  flush();
  return out;
}

/** 本文が参照している図解（`::board`）と用語（`[[id]]`）。文言の検査に使う */
export function collectHelpReferences(blocks: HelpBlock[]): { boards: string[]; terms: string[] } {
  const boards: string[] = [];
  const terms: string[] = [];
  const visit = (inline: HelpInline[]) => {
    for (const n of inline) {
      if (n.type === "term") terms.push(n.id);
      else if (n.type === "strong" || n.type === "em" || n.type === "link") visit(n.children);
    }
  };
  for (const b of blocks) {
    switch (b.type) {
      case "board":
        boards.push(b.id);
        break;
      case "heading":
      case "paragraph":
      case "quote":
        visit(b.children);
        break;
      case "list":
        b.items.forEach(visit);
        break;
      case "table":
        b.header.forEach(visit);
        b.rows.forEach((r) => r.forEach(visit));
        break;
    }
  }
  return { boards, terms };
}

/** インラインを平文にする（検索・読み上げ用） */
export function helpInlineText(inline: HelpInline[]): string {
  return inline
    .map((n) => {
      switch (n.type) {
        case "text":
        case "code":
          return n.text;
        case "term":
          return n.label ?? n.id;
        case "image":
          return n.alt;
        case "br":
          return "\n";
        default:
          return helpInlineText(n.children);
      }
    })
    .join("");
}
