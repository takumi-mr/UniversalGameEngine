// uge-ext check: ビルドしてから、ホストがインストール時に行う適合性テストを手元で走らせる
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkExtension, formatReports } from "@engine/extension-builder/check";
import { listTemplates } from "@engine/extension-builder/init";

const TEMPLATE = join(import.meta.dir, "..", "sdk", "templates", "game-extension");
const BROKEN = join(import.meta.dir, "__fixtures__", "no-schema");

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

  it("uge-ext init のほかの雛形も全部通る（ヘルプ・決定化まで）", async () => {
    const templates = await listTemplates(join(import.meta.dir, "..", "sdk", "templates"));
    for (const { dir, manifest } of templates) {
      if (dir === TEMPLATE) continue;
      const result = await checkExtension({ root: dir, outDir: join(tmp, manifest.id) });
      expect({
        id: manifest.id,
        ok: result.ok,
        text: result.ok ? "" : formatReports(result.reports),
      }).toEqual({ id: manifest.id, ok: true, text: "" });
      expect(result.reports.map((r) => r.type)).toEqual([manifest.type, `${manifest.type} (help)`]);
    }
  }, 180_000);

  it("ルールとして動かないものは落ち、理由が読める", async () => {
    const result = await checkExtension({ root: BROKEN, outDir: join(tmp, "broken") });
    expect(result.ok).toBe(false);
    const text = formatReports(result.reports);
    expect(text).toContain("❌ no_schema_fixture");
    expect(text).toContain("✗ actionSchema");
  }, 60_000);
});
