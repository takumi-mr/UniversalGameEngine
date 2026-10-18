// サンドボックス（@engine/extension-sandbox の guest/runtime.ts）が渡す共有モジュールは、ホストの core と同じでなければならない
// （バックエンドで動いていたバンドルが、サンドボックスに移っても同じものを import できるように）
import { describe, expect, it } from "bun:test";
import { ExtensionSandbox } from "@engine/extension-sandbox/sandbox";
import { coreSharedModules } from "@engine/extension-host/sharedModules";

describe("coreSharedModules", () => {
  it("サンドボックスも同じモジュールを渡す", async () => {
    const ids = Object.keys(coreSharedModules);
    const sandbox = await ExtensionSandbox.create({
      name: "@test/shared-modules",
      files: new Map([
        [
          "server/index.js",
          `const ids = ${JSON.stringify(ids)};
           const out = [];
           for (const id of ids) {
             try { await globalThis.__UGE_SHARED__.import(id); out.push(id); } catch {}
           }
           export default out;`,
        ],
      ]),
    });
    try {
      expect((await sandbox.importEntry("server/index.js")).default).toEqual(ids);
    } finally {
      sandbox.dispose();
    }
  });
});
