// @vitest-environment node
// app://bundle/ の要求 → dist のファイルの対応（Electron のパッケージ版で画面・静的ファイルを配る）
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_URL, resolveAppRequest } from "./appProtocol";

const DIST = path.resolve("/app/dist");
const FILES = new Set(
  ["index.html", "assets/index-abc.js", "sounds/common/game_start.mp3", "favicon.svg"].map((f) =>
    path.join(DIST, f),
  ),
);
const isFile = (file: string) => FILES.has(file);
const resolve = (pathname: string) =>
  resolveAppRequest(DIST, new URL(pathname, APP_URL).href, isFile);

describe("resolveAppRequest", () => {
  it("dist にあるファイルはそのまま返す（ルート絶対パスの静的ファイルを含む）", () => {
    expect(resolve("/assets/index-abc.js")).toEqual({
      file: path.join(DIST, "assets/index-abc.js"),
    });
    expect(resolve("/sounds/common/game_start.mp3")).toEqual({
      file: path.join(DIST, "sounds/common/game_start.mp3"),
    });
  });

  it("ルートと SPA のルート（拡張子の無いパス）は index.html を返す", () => {
    const index = { file: path.join(DIST, "index.html") };
    expect(resolve("/")).toEqual(index);
    expect(resolve("/selection")).toEqual(index);
    expect(resolve("/game/uno/423d56a5-212d-4b57-9b85-bd9bdff4363b")).toEqual(index);
    expect(resolve("/admin/extensions?tab=1#x")).toEqual(index);
  });

  it("拡張子のある無いファイルは 404（音源を置いていないときに index.html を音として読ませない）", () => {
    expect(resolve("/sounds/common/missing.mp3")).toEqual({ notFound: true });
    expect(resolve("/assets/games/chess/models/king.glb")).toEqual({ notFound: true });
  });

  it("深いルートからの相対パスで assets を探さない（base が / でないと起きる）", () => {
    expect(resolve("/game/uno/assets/index-abc.js")).toEqual({ notFound: true });
  });

  it("dist の外は返さない", () => {
    // URL の正規化で dist の中に収まるもの（/%2e%2e/x → /x）は dist の中を、収まらないものは 404 を返す
    const everything = () => true;
    for (const pathname of [
      "/%2e%2e/secret.txt",
      "/%2e%2e/%2e%2e/etc/passwd",
      "/assets/%2e%2e%2f%2e%2e%2fsecret",
      "/assets/..%2f..%2f..%2fsecret.txt",
      "/assets/..%5c..%5c..%5csecret.txt",
    ]) {
      const target = resolveAppRequest(DIST, new URL(pathname, APP_URL).href, everything);
      if ("file" in target) expect(target.file.startsWith(DIST + path.sep)).toBe(true);
    }
    expect(resolve("/assets/%2e%2e%2f%2e%2e%2fsecret")).toEqual({ notFound: true });
  });

  it("不正なエスケープは 404", () => {
    expect(resolve("/%E0%A4%A")).toEqual({ notFound: true });
  });
});
