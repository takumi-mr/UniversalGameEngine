// apps/frontend/src/extensionBundles/browserSandbox.ts
//
// ページの中で拡張機能のサーバー向けのエントリ（ルール・文言・ヘルプ・効果音）を動かすサンドボックス（@engine/extension-sandbox）。
// サーバーと同じ QuickJS（WASM）を使い、ゲスト側のコードはビルドの時点でまとめたもの（vite.config.ts の uge-guest-runtime）。
// 拡張機能を使うときだけ読み込む（remoteExtensions.ts が遅延 import する）。WASM の読み込みに CSP の 'wasm-unsafe-eval' が要る。
import { newVariant } from "quickjs-emscripten-core";
import releaseSyncVariant from "@jitl/quickjs-wasmfile-release-sync";
import wasmUrl from "@jitl/quickjs-wasmfile-release-sync/wasm?url";
import guestRuntime from "virtual:uge-guest-runtime";
import { ExtensionSandbox, type SandboxEngine } from "@engine/extension-sandbox/sandboxCore";

export { ExtensionSandbox };

const engine: SandboxEngine = {
  variant: newVariant(releaseSyncVariant, { wasmLocation: wasmUrl }),
  guestRuntime: () => Promise.resolve(guestRuntime),
};

export const browserSandboxEngine = (): SandboxEngine => engine;
