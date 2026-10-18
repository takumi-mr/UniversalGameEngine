// packages/extension-builder/rewriteSharedImports.ts
//
// バンドル（ビルド後の ESM）の中の共有モジュール（SDK・Vue など。@engine/sdk/extension/bundle の SHARED_MODULE_IDS）の
// import を、ホストが置く globalThis.__UGE_SHARED__ から受け取る形に書き換える。
//
//   import { ref, computed as c } from "vue";   →  const { ref, computed: c } = await globalThis.__UGE_SHARED__.import("vue");
//   import * as THREE from "three";             →  const THREE = await globalThis.__UGE_SHARED__.import("three");
//   import z from "zod";                        →  const { default: z } = await globalThis.__UGE_SHARED__.import("zod");
//   import("three")                             →  globalThis.__UGE_SHARED__.import("three")
//
// ブラウザでも Bun でも同じように動き、import map やモジュール解決の設定が要らない。
// 書き換えるのはビルダー（rolldown）が出力した正規化済みの import 文なので、文の形は限られている。
import { builtinModules } from "node:module";
import { init, parse } from "es-module-lexer";
import {
  SDK_PACKAGE_NAME,
  SHARED_MODULES_GLOBAL,
  isSharedModuleId,
  toSharedModuleId,
} from "@engine/sdk/extension/bundle";

const registry = `globalThis.${SHARED_MODULES_GLOBAL}`;
const IDENT = /^[A-Za-z_$][\w$]*$/;

/** `a`, `a as b`, `default as b` の並び（`{ ... }` の中身）を分割代入の形にする */
function namedToPattern(inner: string, specifier: string): string {
  const parts = inner
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) => {
      const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(item);
      if (!m) throw new Error(`Unsupported import specifier "${item}" from "${specifier}"`);
      return m[2] && m[2] !== m[1] ? `${m[1]}: ${m[2]}` : m[1]!;
    });
  return `{ ${parts.join(", ")} }`;
}

/** 静的 import 文 1 つを書き換える */
function rewriteStatement(statement: string, specifier: string, index: number): string {
  const load = `await ${registry}.import(${JSON.stringify(specifier)})`;
  if (/^export\b/.test(statement)) {
    throw new Error(
      `Re-exporting from the shared module "${specifier}" is not supported in bundles (${statement})`,
    );
  }
  // import "vue";（副作用だけ）
  const bare = /^import\s*(['"])[^'"]+\1\s*;?$/.exec(statement);
  if (bare) return `${load};`;

  const m = /^import\s+([\s\S]+?)\s+from\s*(['"])[^'"]+\2\s*;?$/.exec(statement);
  if (!m) throw new Error(`Unsupported import statement: ${statement}`);
  const clause = m[1]!.trim();

  // * as NS
  const ns = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
  if (ns) return `const ${ns[1]} = ${load};`;
  // { a, b as c }
  const named = /^\{([\s\S]*)\}$/.exec(clause);
  if (named) return `const ${namedToPattern(named[1]!, specifier)} = ${load};`;
  // Default / Default, { ... } / Default, * as NS
  const withDefault = /^([A-Za-z_$][\w$]*)\s*(?:,\s*([\s\S]+))?$/.exec(clause);
  if (withDefault && IDENT.test(withDefault[1]!)) {
    const def = withDefault[1]!;
    const rest = withDefault[2]?.trim();
    if (!rest) return `const { default: ${def} } = ${load};`;
    const tmp = `__uge_shared_${index}`;
    const restNs = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(rest);
    if (restNs)
      return `const ${tmp} = ${load}; const ${def} = ${tmp}.default; const ${restNs[1]} = ${tmp};`;
    const restNamed = /^\{([\s\S]*)\}$/.exec(rest);
    if (restNamed) {
      return `const ${tmp} = ${load}; const ${def} = ${tmp}.default; const ${namedToPattern(restNamed[1]!, specifier)} = ${tmp};`;
    }
  }
  throw new Error(`Unsupported import clause "${clause}" from "${specifier}"`);
}

export interface RewriteResult {
  code: string;
  /** 書き換えた共有モジュール */
  shared: string[];
}

const NODE_BUILTINS: ReadonlySet<string> = new Set(builtinModules);
const isNodeBuiltin = (id: string) => id.startsWith("node:") || NODE_BUILTINS.has(id);

/**
 * チャンク 1 つの共有モジュールの import を書き換える。
 * 相対パス（./ ../）の import はそのまま残し、それ以外（共有でもバンドル内でもないもの）が残っていたら例外にする
 * （ホストで解決できないため）。Node の組み込み（assert・node:fs など）も断る: ホストはサーバー向けのコードを
 * サンドボックス（@engine/extension-sandbox。QuickJS）で動かし、そこでは Node の組み込みを import できないため
 */
export async function rewriteSharedImports(code: string, fileName: string): Promise<RewriteResult> {
  await init;
  const [imports] = parse(code, fileName);
  const shared = new Set<string>();
  let out = "";
  let last = 0;
  imports.forEach((imp, index) => {
    // import.meta
    if (imp.d === -2) return;
    const written = imp.n;
    if (written === undefined) {
      if (imp.d > -1) return; // import(変数) はバンドル内の遅延チャンクではありえないが、書き換えずに残す
      throw new Error(`${fileName}: import without a static specifier`);
    }
    if (written.startsWith("./") || written.startsWith("../")) return;
    if (isNodeBuiltin(written)) {
      throw new Error(
        `${fileName}: "${written}" is a Node built-in module. The host runs extensions in a sandbox ` +
          `where Node built-in modules are not available; write the code without it or bundle a package that does not need Node.`,
      );
    }
    // 公開名の SDK（@takumi-mr/uge-sdk/...）はワークスペースの名前（@engine/sdk/...）の共有モジュールとして受け取る
    const specifier = toSharedModuleId(written);
    if (!isSharedModuleId(specifier)) {
      throw new Error(
        `${fileName}: "${written}" is neither bundled nor provided by the host. ` +
          `Import the SDK from its public entries (${SDK_PACKAGE_NAME}, ${SDK_PACKAGE_NAME}/ui, ...) and bundle other packages.`,
      );
    }
    shared.add(specifier);
    if (imp.d > -1) {
      // 動的 import: `import("x")` 全体（ss〜se）を置き換える
      out += code.slice(last, imp.ss) + `${registry}.import(${JSON.stringify(specifier)})`;
      last = imp.se;
    } else {
      out +=
        code.slice(last, imp.ss) + rewriteStatement(code.slice(imp.ss, imp.se), specifier, index);
      // 文末の ; は書き換え後の文に含めたので読み飛ばす
      last = code[imp.se] === ";" ? imp.se + 1 : imp.se;
    }
  });
  out += code.slice(last);
  return { code: out, shared: [...shared].sort() };
}
