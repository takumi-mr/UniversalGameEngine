import { describe, expect, it } from "bun:test";
import { rewriteSharedImports } from "@engine/extension-builder/rewriteSharedImports";

const G = "globalThis.__UGE_SHARED__";

describe("rewriteSharedImports", () => {
  it("共有モジュールの静的 import を分割代入に書き換える", async () => {
    const src = [
      `import { ref, computed as c } from "vue";`,
      `import * as THREE from "three";`,
      `import z from "zod";`,
      `import d, { a as b } from "@engine/sdk";`,
      `import "vue-i18n";`,
    ].join("\n");
    const { code, shared } = await rewriteSharedImports(src, "x.js");
    expect(code).toBe(
      [
        `const { ref, computed: c } = await ${G}.import("vue");`,
        `const THREE = await ${G}.import("three");`,
        `const { default: z } = await ${G}.import("zod");`,
        `const __uge_shared_3 = await ${G}.import("@engine/sdk"); const d = __uge_shared_3.default; const { a: b } = __uge_shared_3;`,
        `await ${G}.import("vue-i18n");`,
      ].join("\n"),
    );
    expect(shared).toEqual(["@engine/sdk", "three", "vue", "vue-i18n", "zod"]);
  });

  it("共有モジュールの動的 import を窓口の呼び出しにし、バンドル内の import は残す", async () => {
    const src = `import { a } from "./chunks/a.js";\nconst f = () => import("three");\nconst g = () => import("./chunks/b.js");\n`;
    const { code } = await rewriteSharedImports(src, "x.js");
    expect(code).toBe(
      `import { a } from "./chunks/a.js";\nconst f = () => ${G}.import("three");\nconst g = () => import("./chunks/b.js");\n`,
    );
  });

  it("書き換え後もモジュールとして評価でき、窓口から値を受け取る", async () => {
    const { code } = await rewriteSharedImports(
      `import { answer } from "@engine/sdk";\nexport default answer;\n`,
      "x.js",
    );
    const g = globalThis as Record<string, unknown>;
    const prev = g.__UGE_SHARED__;
    g.__UGE_SHARED__ = { import: async () => ({ answer: 42 }) };
    try {
      const url = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
      const mod = (await import(url)) as { default: number };
      expect(mod.default).toBe(42);
    } finally {
      g.__UGE_SHARED__ = prev;
    }
  });

  it("共有でもバンドル内でもないモジュール・SDK の非公開のファイルはエラー", async () => {
    await expect(rewriteSharedImports(`import x from "lodash";`, "x.js")).rejects.toThrow(
      '"lodash" is neither bundled nor provided by the host',
    );
    await expect(
      rewriteSharedImports(`import { x } from "@engine/sdk/GameRules";`, "x.js"),
    ).rejects.toThrow("@engine/sdk/GameRules");
    await expect(rewriteSharedImports(`import x from "assert";`, "x.js")).rejects.toThrow("assert");
  });

  it("公開名の SDK（@takumi-mr/uge-sdk）はワークスペースの名前の共有モジュールとして受け取る", async () => {
    const src = `import { requireRng } from "@takumi-mr/uge-sdk";
import { vueBoard } from "@takumi-mr/uge-sdk/ui/GameUI";
`;
    const { code, shared } = await rewriteSharedImports(src, "x.js");
    expect(shared).toEqual(["@engine/sdk", "@engine/sdk/ui/GameUI"]);
    expect(code).toContain('import("@engine/sdk")');
    expect(code).toContain('import("@engine/sdk/ui/GameUI")');
    // 公開していないファイルは公開名でも断る
    await expect(
      rewriteSharedImports(`import { x } from "@takumi-mr/uge-sdk/GameRules";`, "x.js"),
    ).rejects.toThrow("@takumi-mr/uge-sdk/GameRules");
  });

  it("Node の組み込みは理由つきで断る（ホストはサンドボックスで動かすので使えない）", async () => {
    for (const src of [`import assert from "assert";`, `import { readFile } from "node:fs";`]) {
      await expect(rewriteSharedImports(src, "x.js")).rejects.toThrow("Node built-in module");
    }
  });

  it("共有モジュールからの再エクスポートはエラー（バンドルで提供する値がホストと食い違うため）", async () => {
    await expect(rewriteSharedImports(`export { ref } from "vue";`, "x.js")).rejects.toThrow(
      "Re-exporting",
    );
  });
});
