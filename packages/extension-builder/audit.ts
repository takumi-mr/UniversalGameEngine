// packages/extension-builder/audit.ts
//
// uge-ext audit: 拡張機能のソースを、ブラウザで動かして困ることをしていないか・人が読んで確かめられる形かを、決まりで調べる。
// ホストは拡張機能のブラウザ向けのコード（画面とルール）をページと同じ権限で動かすので、署名する前（拡張機能のリポジトリの CI）に走らせる。
//
// これは悪意のある作者を止める仕組みではない（JavaScript では決まりをすり抜ける書き方がいくらでもある）。目的は 2 つ:
//   1. うっかり・素直に書いた危ないコード（外への通信・トークンの読み出し・HTML の差し込み）を止める
//   2. すり抜けに使う書き方（eval・名前を組み立てたグローバルの参照・constructor・難読化）を止めて、人のレビューが効く形にする
// どうしても要る箇所は `// uge-audit-allow <rule>: <理由>` を同じ行か 1 行上に書くと通す（報告には残り、レビューで見る場所になる）。
//
// 調べるのは、エントリ（package.json の main）から相対パスの import でたどれるソース（.ts / .js / .vue）だけ
// （テストや生成用のスクリプトはバンドルに入らない）。バンドルに入る依存のパッケージは中を調べず、一覧にして報告する。
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parse as parseScript } from "@babel/parser";
import { parse as parseSfc } from "vue/compiler-sfc";
import { isSharedModuleId, toSharedModuleId } from "@engine/sdk/extension/bundle";

/** 決まりの名前（allow の書き方にも使う） */
export type AuditRule =
  | "eval"
  | "computed-global"
  | "constructor"
  | "with"
  | "dynamic-import"
  | "network"
  | "storage"
  | "dom-injection"
  | "messaging"
  | "obfuscation";

export const AUDIT_RULES: Record<AuditRule, string> = {
  eval: "eval / new Function / 文字列の setTimeout（文字列をコードとして動かす）",
  "computed-global": "window / globalThis などを計算した名前で引く（何を使っているか読めなくなる）",
  constructor: ".constructor / __proto__ を引く（eval を使わずに eval する抜け道）",
  with: "with 文",
  "dynamic-import": "文字列でない import()（何を読み込むか読めなくなる）",
  network:
    "外との通信・画面の移動（fetch・XMLHttpRequest・WebSocket・sendBeacon・window.open・location）",
  storage:
    "ストレージ（localStorage・sessionStorage・indexedDB・document.cookie。ホストのトークンが入っている）",
  "dom-injection":
    "HTML・スクリプトの差し込み（innerHTML・v-html・document.write・<script> / <iframe> の作成）",
  messaging:
    "ページの外とのやりとり（postMessage・parent / top / opener・Worker・BroadcastChannel）",
  obfuscation:
    "難読化に見える書き方（長すぎる行・乱雑な長い文字列・\\x / \\u のエスケープ・_0x の名前・atob）",
};

export interface AuditFinding {
  rule: AuditRule;
  /** パッケージのルートからの相対パス */
  file: string;
  line: number;
  column: number;
  message: string;
  /** uge-audit-allow で通したもの（理由） */
  allowedBecause?: string;
}

export interface AuditReport {
  ok: boolean;
  /** 調べたファイル（パッケージのルートからの相対パス） */
  files: string[];
  /** 通らなかったもの */
  findings: AuditFinding[];
  /** uge-audit-allow で通したもの（レビューで見る場所） */
  allowed: AuditFinding[];
  /** バンドルに入る依存のパッケージ（中は調べていない。ホストが渡す共有モジュールは除く） */
  dependencies: string[];
}

/** AST のノード（Babel の ESTree に近い形。使う項目だけ） */
interface Node {
  type: string;
  loc?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

const isNode = (v: unknown): v is Node =>
  typeof v === "object" && v !== null && typeof (v as Node).type === "string";

/** グローバルのオブジェクト（これを計算した名前で引く・これの危ない項目を引くのを止める） */
const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self", "top", "parent", "frames"]);
const NETWORK_GLOBALS = new Set([
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "WebTransport",
  "RTCPeerConnection",
  "importScripts",
]);
const STORAGE_GLOBALS = new Set(["localStorage", "sessionStorage", "indexedDB", "caches"]);
const MESSAGING_GLOBALS = new Set([
  "postMessage",
  "opener",
  "Worker",
  "SharedWorker",
  "BroadcastChannel",
  "MessageChannel",
]);
const EVAL_GLOBALS = new Set(["eval", "Function", "execScript"]);
const DANGEROUS_TAGS = new Set([
  "script",
  "iframe",
  "frame",
  "object",
  "embed",
  "link",
  "base",
  "meta",
  "form",
]);
const MAX_LINE_LENGTH = 500;
/**
 * 隠したデータに見える長い文字列: 空白の無い base64 / 16 進の塊（文章・盤面のデータは空白・記号・かなが混じるので当たらない）。
 * base64 は文字の偏りが小さい（エントロピーが高い）ものだけ（"aaaa…" や "0101…" のような盤面の並びを除く）
 */
const LONG_STRING = 200;
const BASE64_BLOB = /^[A-Za-z0-9+/=_-]+$/;
const HEX_BLOB = /^[0-9a-f]+$/i;
const BASE64_ENTROPY = 4.5;
const HEX_ENTROPY = 3.5;

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const ALLOW = /uge-audit-allow\s+([a-z-]+(?:\s*,\s*[a-z-]+)*)\s*:\s*(\S.{2,})$/;

/** ファイル 1 つの allow（行 → 決まり → 理由）。その行と次の行に効く */
function allowsOf(source: string, lineOffset: number): Map<number, Map<string, string>> {
  const out = new Map<number, Map<string, string>>();
  source.split(/\r?\n/).forEach((text, i) => {
    const m = ALLOW.exec(text.replace(/\s*(\*\/|-->)\s*$/, ""));
    if (!m) return;
    const rules = m[1]!.split(",").map((r) => r.trim());
    for (const line of [i + 1 + lineOffset, i + 2 + lineOffset]) {
      const map = out.get(line) ?? new Map<string, string>();
      for (const rule of rules) map.set(rule, m[2]!.trim());
      out.set(line, map);
    }
  });
  return out;
}

/** 名前が値として使われているか（項目名・宣言の名前・型の位置でない） */
function isReference(parent: Node | undefined, key: string): boolean {
  if (!parent) return true;
  switch (parent.type) {
    case "MemberExpression":
    case "OptionalMemberExpression":
      return key === "object" || parent.computed === true;
    case "ObjectProperty":
    case "ObjectMethod":
    case "ClassProperty":
    case "ClassMethod":
    case "ClassPrivateProperty":
      return key === "value" || (key === "key" && parent.computed === true);
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ExportSpecifier":
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return false;
    case "VariableDeclarator":
      return key === "init";
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression":
      return key === "body";
    default:
      return !parent.type.startsWith("TS");
  }
}

const memberName = (node: Node): string | undefined => {
  const property = node.property as Node | undefined;
  if (!property) return undefined;
  if (!node.computed && property.type === "Identifier") return property.name as string;
  if (property.type === "StringLiteral") return property.value as string;
  return undefined;
};

const literalString = (node: unknown): string | undefined => {
  if (!isNode(node)) return undefined;
  if (node.type === "StringLiteral") return node.value as string;
  if (node.type === "TemplateLiteral" && (node.expressions as unknown[]).length === 0) {
    return ((node.quasis as Node[])[0]?.value as { cooked?: string })?.cooked;
  }
  return undefined;
};

interface Collector {
  add(rule: AuditRule, line: number, column: number, message: string): void;
}

/** スクリプト（TS / JS）を調べる。lineOffset は .vue の <script> の始まり */
function auditScript(source: string, lineOffset: number, collect: Collector): void {
  let ast: Node;
  try {
    ast = parseScript(source, {
      sourceType: "module",
      plugins: ["typescript", "jsx", "importAttributes"],
      errorRecovery: false,
    }) as unknown as Node;
  } catch (err) {
    collect.add(
      "obfuscation",
      1 + lineOffset,
      0,
      `cannot be parsed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }
  // このファイルで宣言した名前（同じ名前の自分の変数・import は止めない）
  const declared = new Set<string>();
  const visitDecl = (node: unknown): void => {
    if (!isNode(node)) return;
    if (node.type === "Identifier") declared.add(node.name as string);
    else if (node.type === "ObjectPattern")
      (node.properties as Node[]).forEach((p) => visitDecl(p.value ?? p.argument));
    else if (node.type === "ArrayPattern") (node.elements as unknown[]).forEach(visitDecl);
    else if (node.type === "AssignmentPattern") visitDecl(node.left);
    else if (node.type === "RestElement") visitDecl(node.argument);
  };

  const at = (node: Node) => ({
    line: (node.loc?.start.line ?? 1) + lineOffset,
    column: node.loc?.start.column ?? 0,
  });
  const report = (rule: AuditRule, node: Node, message: string) => {
    const { line, column } = at(node);
    collect.add(rule, line, column, message);
  };

  const walk = (node: Node, visit: (n: Node, parent: Node | undefined, key: string) => void) => {
    const stack: [Node, Node | undefined, string][] = [[node, undefined, ""]];
    while (stack.length > 0) {
      const [n, parent, key] = stack.pop()!;
      visit(n, parent, key);
      for (const [k, v] of Object.entries(n)) {
        if (k === "loc" || k === "start" || k === "end" || k === "extra") continue;
        if (Array.isArray(v)) {
          for (const item of v) if (isNode(item)) stack.push([item, n, k]);
        } else if (isNode(v)) stack.push([v, n, k]);
      }
    }
  };

  // 1 回目: 宣言を集める
  walk(ast, (n) => {
    if (n.type === "VariableDeclarator") visitDecl(n.id);
    else if (n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") visitDecl(n.id);
    else if (
      n.type === "ImportSpecifier" ||
      n.type === "ImportDefaultSpecifier" ||
      n.type === "ImportNamespaceSpecifier"
    )
      visitDecl(n.local);
    if (
      n.type === "FunctionDeclaration" ||
      n.type === "FunctionExpression" ||
      n.type === "ArrowFunctionExpression" ||
      n.type === "ObjectMethod" ||
      n.type === "ClassMethod"
    )
      (n.params as unknown[]).forEach(visitDecl);
    if (n.type === "CatchClause") visitDecl(n.param);
  });
  const isGlobal = (name: string) => !declared.has(name);

  // 2 回目: 決まりを調べる
  walk(ast, (n, parent, key) => {
    switch (n.type) {
      case "Identifier": {
        const name = n.name as string;
        if (/^_0x[0-9a-f]{3,}$/i.test(name)) {
          report("obfuscation", n, `obfuscated-looking identifier ${name}`);
        }
        if ([...name].some((ch) => ch.charCodeAt(0) > 0x7f)) {
          report("obfuscation", n, `non-ASCII identifier ${name}`);
        }
        if (!isReference(parent, key) || !isGlobal(name)) return;
        if (EVAL_GLOBALS.has(name)) report("eval", n, `${name} runs a string as code`);
        else if (NETWORK_GLOBALS.has(name)) report("network", n, `${name} talks to a server`);
        else if (STORAGE_GLOBALS.has(name)) report("storage", n, `${name} is storage`);
        else if (MESSAGING_GLOBALS.has(name)) report("messaging", n, `${name}`);
        else if (name === "location") report("network", n, "location navigates the page");
        else if (name === "atob" || name === "btoa" || name === "unescape") {
          report("obfuscation", n, `${name} decodes hidden text`);
        }
        return;
      }
      case "MemberExpression":
      case "OptionalMemberExpression": {
        const object = n.object as Node;
        const name = memberName(n);
        if (name === "constructor" || name === "__proto__" || name === "__defineGetter__") {
          report("constructor", n, `.${name}`);
        }
        if (object.type === "Identifier" && isGlobal(object.name as string)) {
          const base = object.name as string;
          if (GLOBAL_OBJECTS.has(base) || base === "document" || base === "navigator") {
            if (n.computed && name === undefined) {
              report("computed-global", n, `${base}[…] with a computed name`);
            }
          }
          const full = `${base}.${name ?? "?"}`;
          if (GLOBAL_OBJECTS.has(base) && name) {
            if (EVAL_GLOBALS.has(name)) report("eval", n, full);
            else if (NETWORK_GLOBALS.has(name) || name === "open" || name === "location") {
              report("network", n, full);
            } else if (STORAGE_GLOBALS.has(name)) report("storage", n, full);
            else if (MESSAGING_GLOBALS.has(name) || ["parent", "top", "opener"].includes(name)) {
              report("messaging", n, full);
            }
          }
          if (base === "document" && name) {
            if (name === "cookie") report("storage", n, "document.cookie");
            else if (name === "write" || name === "writeln") report("dom-injection", n, full);
            else if (name === "location" || name === "domain") report("network", n, full);
          }
          if (base === "navigator" && name) {
            if (name === "sendBeacon") report("network", n, full);
            else if (["serviceWorker", "credentials", "clipboard"].includes(name)) {
              report("storage", n, full);
            }
          }
          if (base === "String" && name === "fromCharCode" && parent?.type === "CallExpression") {
            const args = parent.arguments as Node[];
            if (args.length >= 4 || args.some((a) => a.type === "SpreadElement")) {
              report("obfuscation", n, "String.fromCharCode builds hidden text");
            }
          }
        }
        if (
          name === "insertAdjacentHTML" ||
          name === "outerHTML" ||
          name === "innerHTML" ||
          name === "srcdoc"
        ) {
          const assigned =
            name === "insertAdjacentHTML" ||
            (parent?.type === "AssignmentExpression" && key === "left");
          if (assigned) report("dom-injection", n, `.${name}`);
        }
        return;
      }
      case "CallExpression":
      case "OptionalCallExpression":
      case "NewExpression": {
        const callee = n.callee as Node;
        const args = n.arguments as Node[];
        if (callee.type === "Import") {
          if (literalString(args[0]) === undefined) {
            report("dynamic-import", n, "import() with a computed specifier");
          }
          return;
        }
        if (
          callee.type === "Identifier" &&
          ["setTimeout", "setInterval"].includes(callee.name as string) &&
          literalString(args[0]) !== undefined
        ) {
          report("eval", n, `${callee.name as string} with a string runs it as code`);
        }
        const calleeName =
          callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression"
            ? memberName(callee)
            : undefined;
        if (calleeName === "createElement" || calleeName === "createElementNS") {
          const tag = literalString(args[calleeName === "createElementNS" ? 1 : 0]);
          if (tag === undefined) report("dom-injection", n, `${calleeName} with a computed tag`);
          else if (DANGEROUS_TAGS.has(tag.toLowerCase())) {
            report("dom-injection", n, `${calleeName}("${tag}")`);
          }
        }
        if (calleeName === "assign" || calleeName === "replace") {
          const object = (callee.object as Node) ?? {};
          if (object.type === "Identifier" && object.name === "location") {
            report("network", n, `location.${calleeName}()`);
          }
        }
        return;
      }
      case "AssignmentExpression": {
        const left = n.left as Node;
        if (
          (left.type === "MemberExpression" &&
            memberName(left) === "href" &&
            (left.object as Node).type === "Identifier" &&
            (left.object as Node).name === "location") ||
          (left.type === "Identifier" && left.name === "location")
        ) {
          report("network", n, "assigning to location navigates the page");
        }
        return;
      }
      case "WithStatement":
        report("with", n, "with statement");
        return;
      case "StringLiteral":
      case "TemplateElement": {
        const raw = String((n.extra as { raw?: string } | undefined)?.raw ?? n.value ?? "");
        const text =
          n.type === "StringLiteral"
            ? (n.value as string)
            : ((n.value as { raw: string }).raw ?? "");
        if (/\\x[0-9a-f]{2}|\\u[0-9a-f]{4}|\\u\{/i.test(n.type === "StringLiteral" ? raw : text)) {
          report("obfuscation", n, "escaped characters (\\x / \\u) in a string");
        }
        if (text.length >= LONG_STRING) {
          const h = entropy(text);
          const blob =
            (HEX_BLOB.test(text) && h >= HEX_ENTROPY) ||
            (BASE64_BLOB.test(text) && h >= BASE64_ENTROPY);
          if (blob) {
            report(
              "obfuscation",
              n,
              `long encoded-looking string (${text.length} chars, entropy ${h.toFixed(1)})`,
            );
          }
        }
        return;
      }
    }
  });
}

interface TemplateNode {
  type: number;
  tag?: string;
  loc: { start: { line: number; column: number } };
  props?: {
    type: number;
    name: string;
    value?: { content: string };
    arg?: { content?: string };
    loc: { start: { line: number; column: number } };
  }[];
  children?: TemplateNode[];
}

/** .vue の <template> を調べる（v-html・<script> などのタグ・on* の属性） */
function auditTemplate(root: TemplateNode, collect: Collector): void {
  const stack: TemplateNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === 1 && node.tag) {
      if (DANGEROUS_TAGS.has(node.tag.toLowerCase())) {
        collect.add(
          "dom-injection",
          node.loc.start.line,
          node.loc.start.column,
          `<${node.tag}> in the template`,
        );
      }
      for (const prop of node.props ?? []) {
        const at = prop.loc.start;
        // 7: ディレクティブ（v-html / v-bind:innerHTML）、6: 普通の属性
        if (prop.type === 7 && prop.name === "html") {
          collect.add("dom-injection", at.line, at.column, "v-html inserts raw HTML");
        } else if (
          prop.type === 7 &&
          prop.name === "bind" &&
          ["innerHTML", "outerHTML", "srcdoc"].includes(prop.arg?.content ?? "")
        ) {
          collect.add("dom-injection", at.line, at.column, `:${prop.arg?.content} binding`);
        } else if (prop.type === 6 && /^on[a-z]/i.test(prop.name)) {
          collect.add("dom-injection", at.line, at.column, `inline handler ${prop.name}`);
        }
      }
    }
    for (const child of node.children ?? []) stack.push(child);
  }
}

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs", ".vue"];

/** 相対パスの import を解決する（拡張子・index を補う）。解決できなければ undefined */
function resolveRelative(fromFile: string, specifier: string): string | undefined {
  const base = resolve(dirname(fromFile), specifier.split("?")[0]!);
  const candidates = [
    base,
    ...SOURCE_EXTENSIONS.map((ext) => base + ext),
    ...SOURCE_EXTENSIONS.map((ext) => join(base, `index${ext}`)),
  ];
  // 型だけの .js → .ts（TypeScript の書き方）
  if (base.endsWith(".js")) candidates.push(base.slice(0, -3) + ".ts");
  return candidates.find((c) => existsSync(c) && SOURCE_EXTENSIONS.some((e) => c.endsWith(e)));
}

/** import している指定子（静的・動的・再エクスポート。型だけの import も含む） */
function importsOf(source: string): string[] {
  const out: string[] = [];
  const re =
    /(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']|import\s*["']([^"']+)["']|import\(\s*["'`]([^"'`]+)["'`]\s*\)/g;
  for (const m of source.matchAll(re)) out.push((m[1] ?? m[2] ?? m[3])!);
  return out;
}

/** パッケージ名（@scope/name/sub → @scope/name） */
const packageName = (specifier: string) => {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
};

export interface AuditOptions {
  /** 拡張機能のパッケージのディレクトリ（package.json がある場所） */
  root: string;
}

/** 拡張機能のソースを調べる */
export async function auditExtension(options: AuditOptions): Promise<AuditReport> {
  const root = resolve(options.root);
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
    name?: string;
    main?: string;
  };
  // 自分のパッケージの名前での import（@engine/ext-<name>/rules/... など）は自分のファイル
  const selfPrefix = pkg.name ? `${pkg.name}/` : undefined;
  const entry = resolve(root, pkg.main ?? "index.ts");
  const queue = [entry];
  const seen = new Set<string>();
  const dependencies = new Set<string>();
  const findings: AuditFinding[] = [];
  const allowed: AuditFinding[] = [];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await readFile(file, "utf8");
    const rel = relative(root, file).split(sep).join("/");

    const blocks: { content: string; lineOffset: number }[] = [];
    let template: TemplateNode | undefined;
    if (file.endsWith(".vue")) {
      const { descriptor } = parseSfc(source, { filename: file });
      for (const block of [descriptor.script, descriptor.scriptSetup]) {
        if (block) blocks.push({ content: block.content, lineOffset: block.loc.start.line - 1 });
      }
      template = descriptor.template?.ast as unknown as TemplateNode | undefined;
    } else {
      blocks.push({ content: source, lineOffset: 0 });
    }

    const allows = allowsOf(source, 0);
    const collect: Collector = {
      add(rule, line, column, message) {
        const reason = allows.get(line)?.get(rule);
        const finding: AuditFinding = { rule, file: rel, line, column, message };
        if (reason) allowed.push({ ...finding, allowedBecause: reason });
        else findings.push(finding);
      },
    };

    source.split(/\r?\n/).forEach((text, i) => {
      if (text.length > MAX_LINE_LENGTH) {
        collect.add("obfuscation", i + 1, 0, `line is ${text.length} characters long`);
      }
    });
    for (const block of blocks) {
      auditScript(block.content, block.lineOffset, collect);
      for (const specifier of importsOf(block.content)) {
        const self = selfPrefix && specifier.startsWith(selfPrefix);
        if (specifier.startsWith("./") || specifier.startsWith("../") || self) {
          if (/\?(url|raw|inline)/.test(specifier)) continue; // 画像・モデルなどのファイル
          const target = self
            ? resolveRelative(join(root, "index.ts"), `./${specifier.slice(selfPrefix.length)}`)
            : resolveRelative(file, specifier);
          if (target) queue.push(target);
        } else if (!isSharedModuleId(toSharedModuleId(specifier))) {
          dependencies.add(packageName(specifier));
        }
      }
    }
    if (template) auditTemplate(template, collect);
  }

  const byPlace = (a: AuditFinding, b: AuditFinding) =>
    a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column;
  return {
    ok: findings.length === 0,
    files: [...seen].map((f) => relative(root, f).split(sep).join("/")).sort(),
    findings: findings.sort(byPlace),
    allowed: allowed.sort(byPlace),
    dependencies: [...dependencies].sort(),
  };
}

/** 報告を人が読む形にする */
export function formatAudit(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`🔎 audited ${report.files.length} file(s)`);
  for (const f of report.findings) {
    lines.push(`  ❌ ${f.file}:${f.line}:${f.column + 1}  [${f.rule}] ${f.message}`);
  }
  if (report.allowed.length > 0) {
    lines.push("  allowed by uge-audit-allow (review these):");
    for (const f of report.allowed) {
      lines.push(
        `  ⚠ ${f.file}:${f.line}:${f.column + 1}  [${f.rule}] ${f.message} — ${f.allowedBecause}`,
      );
    }
  }
  if (report.dependencies.length > 0) {
    lines.push(
      `  📦 bundled packages (not audited; review them): ${report.dependencies.join(", ")}`,
    );
  }
  if (report.findings.length > 0) {
    const rules = [...new Set(report.findings.map((f) => f.rule))];
    lines.push("");
    for (const rule of rules) lines.push(`  ${rule}: ${AUDIT_RULES[rule]}`);
    lines.push(
      "  If one is really needed, add `// uge-audit-allow <rule>: <reason>` on that line or the line above.",
    );
  }
  return lines.join("\n");
}
