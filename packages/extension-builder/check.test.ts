// uge-ext check: ビルドしてから、ホストがインストール時に行う適合性テストを手元で走らせる
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkExtension, formatReports } from "@engine/extension-builder/check";

const TEMPLATE = join(import.meta.dir, "..", "sdk", "templates", "game-extension");
const BROKEN = join(import.meta.dir, "__fixtures__", "node-builtin");

let tmp: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "uge-check-"));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("checkExtension", () => {
  it("雛形は全部通る", async () => {
    const result = await checkExtension({ root: TEMPLATE, outDir: join(tmp, "template") });
    expect(result.ok).toBe(true);
    // ゲームの適合性テストと、ヘルプの検査（雛形は図解・チュートリアルを持つ）
    expect(result.reports.map((r) => r.type)).toEqual(["nim_template", "nim_template (help)"]);
    expect(formatReports(result.reports)).toContain("✅ nim_template");
  }, 60_000);

  it("ルールとして動かないものは落ち、理由が読める", async () => {
    const result = await checkExtension({ root: BROKEN, outDir: join(tmp, "broken") });
    expect(result.ok).toBe(false);
    const text = formatReports(result.reports);
    expect(text).toContain("❌ node_builtin_fixture");
    expect(text).toContain("✗ actionSchema");
  }, 60_000);
});
