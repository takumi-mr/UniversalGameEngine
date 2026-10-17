// packages/extension-builder/check.ts
//
// uge-ext check: 拡張機能をビルドし、ホストがインストール時に行うのと同じ適合性テスト
// （@engine/shared/conformance。例外・決定論・Math.random・actionSchema・マスク。あわせて、どの項目が誰に見えるかの一覧）と、
// ヘルプの検査（文言のそろい・図解と用語の参照・チュートリアルを通して遊べるか）を手元で走らせる。
// エンジンはビルダーに同梱しているので、作者はホストが無くても確かめられる。
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SDK_VERSION } from "@engine/sdk/extension/bundle";
import type { AnyGameExtension } from "@engine/sdk/ui/GameUI";
import { loadExtensionBundle } from "@engine/sdk/extension/loader";
import { installSharedModules } from "@engine/sdk/extension/sharedModules";
import {
  runGameConformance,
  type ConformanceReport,
} from "@engine/shared/conformance/gameConformance";
import { runHelpConformance } from "@engine/shared/conformance/helpConformance";
import { formatVisibility } from "@engine/shared/conformance/visibility";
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

/** ビルド済みのバンドル（outDir）のゲームを、ホストのサーバーと同じく server/ から読み込む */
export async function loadServerExtensions(outDir: string): Promise<AnyGameExtension[]> {
  installSharedModules(builderSharedModules);
  const { extensions } = await loadExtensionBundle<AnyGameExtension>({
    manifest: JSON.parse(await readFile(join(outDir, "manifest.json"), "utf8")),
    target: "server",
    importEntry: (path) => import(freshFileUrl(join(outDir, path))),
    hostSdkVersion: SDK_VERSION,
  });
  return extensions;
}

/** ビルド済みのバンドル（outDir）の全ゲームに適合性テストを走らせる */
export async function checkBundle(outDir: string): Promise<ConformanceReport[]> {
  const extensions = await loadServerExtensions(outDir);
  // エンジンが対局ごとに出すログ（終局のメッセージなど）で結果が読みにくくならないよう、テスト中は console.log を止める
  const log = console.log;
  console.log = () => {};
  try {
    const help = extensions
      .map((ext) => runHelpConformance(ext))
      .filter((r) => r.checks.length > 0)
      .map((r) => ({ ...r, type: `${r.type} (help)` }));
    return [...extensions.map((def) => runGameConformance(def)), ...help];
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
        // どの項目が誰に見えるか（失敗にはしない。Secret の包み忘れを見つける手がかり）
        ...(r.visibility ? formatVisibility(r.visibility) : []),
        // 失敗ではないが知っておくとよいこと（決定化が無い等）
        ...(r.notes ?? []).map((n) => `   ℹ ${n.message}`),
      ].join("\n"),
    )
    .join("\n");
}
