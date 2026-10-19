// packages/extension-sandbox/sandbox.ts
//
// サーバー（バックエンド・AI ワーカー・学習サーバー・ビルダー）向けの入口。サンドボックスの本体は sandboxCore.ts（Node / Bun の API を使わない）。
// ここでは既定の SandboxEngine（パッケージの .wasm と、`bun build` でまとめたゲスト側のコード）を置き、環境変数の上限を読む。
import { newVariant } from "quickjs-emscripten-core";
import releaseSyncVariant from "@jitl/quickjs-wasmfile-release-sync";
import { loadGuestRuntime } from "@engine/extension-sandbox/guestRuntime";
import { setDefaultSandboxEngine, type SandboxLimits } from "@engine/extension-sandbox/sandboxCore";

export * from "@engine/extension-sandbox/sandboxCore";

/**
 * QuickJS の WASM。普段はパッケージの .wasm ファイルを読む。サーバーを 1 つの実行ファイルにまとめたとき
 * （デスクトップ版のオフラインモードのサイドカー、apps/backend/scripts/buildSidecar.ts）はファイルが無いので、
 * ビルドが埋め込んだバイト列（UGE_SANDBOX_WASM_BASE64）から作る
 */
function quickJsVariant(): typeof releaseSyncVariant {
  const embedded = process.env.UGE_SANDBOX_WASM_BASE64;
  if (!embedded) return releaseSyncVariant;
  const bytes = Buffer.from(embedded, "base64");
  const wasmBinary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return newVariant(releaseSyncVariant, { wasmBinary });
}

setDefaultSandboxEngine(() => ({ variant: quickJsVariant(), guestRuntime: loadGuestRuntime }));

const positiveNumber = (raw: string | undefined): number | undefined => {
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/**
 * 環境変数の上限（無ければ既定値）。ゲームサーバー・AI ワーカー・学習サーバーで同じ値を使う:
 *   EXTENSION_SANDBOX_CALL_TIMEOUT_MS  1 回の呼び出し（既定 5000）
 *   EXTENSION_SANDBOX_LOAD_TIMEOUT_MS  読み込み（既定 15000）
 *   EXTENSION_SANDBOX_MEMORY_MB        メモリ（既定 256）
 */
export function sandboxLimitsFromEnv(
  env: Record<string, string | undefined> = process.env,
): Partial<SandboxLimits> {
  const memoryMb = positiveNumber(env.EXTENSION_SANDBOX_MEMORY_MB);
  return {
    callTimeoutMs: positiveNumber(env.EXTENSION_SANDBOX_CALL_TIMEOUT_MS),
    loadTimeoutMs: positiveNumber(env.EXTENSION_SANDBOX_LOAD_TIMEOUT_MS),
    memoryBytes: memoryMb === undefined ? undefined : memoryMb * 1024 * 1024,
  };
}
