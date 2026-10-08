// CHANGELOG.md に今の版の節があること（版を上げたら変更履歴も書く）
import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SDK_VERSION } from "@engine/sdk/extension/bundle";

describe("CHANGELOG.md", () => {
  it("今の版（SDK_VERSION）の節がある", async () => {
    const changelog = await readFile(join(import.meta.dir, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain(`## [${SDK_VERSION}] - `);
  });
});
