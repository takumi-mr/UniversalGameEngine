// packages/extension-builder/check.ts
//
// uge-ext check: 拡張機能をビルドし、ホストがインストール時に行うのと同じ適合性テスト
// （@engine/shared/conformance。例外・決定論・Math.random・actionSchema・マスク）を手元で走らせる。
// エンジンはビルダーに同梱しているので、作者はホストが無くても確かめられる。
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SDK_VERSION } from "@engine/sdk/extension/bundle";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import { installSharedModules } from "@engine/sdk/extension/sharedModules";
import {
  runGameConformance,
  type ConformanceReport,
} from "@engine/shared/conformance/gameConformance";
import {
  buildExtension,
  freshFileUrl,
  type BuildExtensionOptions,
  type BuildExtensionResult,
} from "@engine/extension-builder/build";
import { builderSharedModules } from "@engine/extension-builder/sharedModules";

export interface CheckResult {
  build: BuildExtensionResult;
  reports: ConformanceReport[];
  ok: boolean;
}

/** ビルド済みのバンドル（outDir）の全ゲームに適合性テストを走らせる */
export async function checkBundle(outDir: string): Promise<ConformanceReport[]> {
  installSharedModules(builderSharedModules);
  const { extensions } = await loadExtensionBundle({
    manifest: JSON.parse(await readFile(join(outDir, "manifest.json"), "utf8")),
    target: "server",
    importEntry: (path) => import(freshFileUrl(join(outDir, path))),
    hostSdkVersion: SDK_VERSION,
  });
  // エンジンが対局ごとに出すログ（終局のメッセージなど）で結果が読みにくくならないよう、テスト中は console.log を止める
  const log = console.log;
  console.log = () => {};
  try {
    return extensions.map((def) => runGameConformance(def));
  } finally {
    console.log = log;
  }
}

/** ビルドしてから適合性テストを走らせる */
export async function checkExtension(options: BuildExtensionOptions): Promise<CheckResult> {
  const build = await buildExtension(options);
  const reports = await checkBundle(build.outDir);
  return { build, reports, ok: reports.every((r) => r.ok) };
}

/** 結果を人が読む形にする */
export function formatReports(reports: readonly ConformanceReport[]): string {
  return reports
    .map((r) =>
      [
        `${r.ok ? "✅" : "❌"} ${r.type}`,
        ...r.checks.map((c) => `   ${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : `: ${c.detail}`}`),
      ].join("\n"),
    )
    .join("\n");
}
