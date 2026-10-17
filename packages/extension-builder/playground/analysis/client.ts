// packages/extension-builder/playground/analysis/client.ts
//
// 「解析」タブから開発サーバーの解析（POST /__uge/analyze）を呼ぶ。返ってくる NDJSON を 1 行ずつ読み、
// 進み具合を知らせて、最後の報告を返す。signal で止めると、サーバーの解析も止まる。
import type { AnalyzeRequest, AnalyzeResult } from "@engine/extension-builder/analyze";
import type { DevAnalysisMessage } from "@engine/extension-builder/dev";
import type { AnalysisProgress } from "@engine/shared/analysis/gameAnalysis";

export async function requestAnalysis(
  request: AnalyzeRequest,
  options: { signal?: AbortSignal; onProgress?: (p: AnalysisProgress) => void } = {},
): Promise<{ build: number; result: AnalyzeResult }> {
  const res = await fetch("/__uge/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal: options.signal,
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line) as DevAnalysisMessage;
      if (message.kind === "progress") options.onProgress?.(message);
      else if (message.kind === "error") throw new Error(message.message);
      else return { build: message.build, result: message.result };
    }
    if (done) break;
  }
  throw new Error("The analysis ended without a report");
}

/** 報告を JSON のファイルとして保存させる */
export function downloadJson(name: string, data: unknown): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
