// @vitest-environment node
// Electron のパッケージ版の設定。ビルドは通るのに、できたアプリが画面を出せない・起動時に落ちる設定を検知する
// （実際にビルドして起動する確認は e2e/electronSmoke.ts）
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface FrontendPackageJson {
  main: string;
  build?: { directories?: { output?: string }; files?: string[] };
}

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as FrontendPackageJson;
const grpcClientSource = readFileSync(
  new URL("../network/GrpcNetworkClient.ts", import.meta.url),
  "utf8",
);
const viteConfigSource = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");

describe("electron-builder の設定", () => {
  it("出力先が vite の出力先（dist）と重ならない（重なると dist が同梱から外れ、画面が入らない）", () => {
    const output = pkg.build?.directories?.output;
    expect(output).toBeDefined();
    expect(output?.replace(/\/+$/, "")).not.toBe("dist");
  });

  it("画面（dist）と main / preload（dist-electron）を同梱する", () => {
    const files = pkg.build?.files ?? [];
    expect(files.some((f) => f.startsWith("dist/"))).toBe(true);
    expect(files.some((f) => f.startsWith("dist-electron/"))).toBe(true);
    expect(pkg.main.startsWith("dist-electron/")).toBe(true);
  });
});

describe("main プロセスが実行時に読むファイル", () => {
  it("game.proto はバンドルの隣から読む（パッケージ版にリポジトリの packages/ は無い）", () => {
    expect(grpcClientSource).toMatch(/path\.join\(__dirname, "game\.proto"\)/);
    expect(grpcClientSource).not.toMatch(/\.\.\/packages\/shared\/network\/game\.proto/);
    // vite.config.ts が dist-electron に置く
    expect(viteConfigSource).toMatch(
      /copyFileSync\(PROTO_PATH, path\.join\(outDir, "game\.proto"\)\)/,
    );
  });
});

describe("main（ESM）にまとめない CommonJS のパッケージ", () => {
  it("mDNS（bonjour-service）は外に出し、dependencies に置く（まとめると起動時に require で落ちる）", () => {
    expect(viteConfigSource).toMatch(/external: \[[^\]]*"bonjour-service"/);
    const deps = (
      JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
        dependencies?: Record<string, string>;
      }
    ).dependencies;
    expect(deps?.["bonjour-service"]).toBeDefined();
  });
});
