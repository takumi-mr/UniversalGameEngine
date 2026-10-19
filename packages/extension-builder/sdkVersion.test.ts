// manifest.sdk に書く SDK の版: 作者のプロジェクトの @takumi-mr/uge-sdk、ワークスペースでは同梱した SDK
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SDK_PACKAGE_NAME, SDK_VERSION } from "@engine/sdk/extension/bundle";
import { resolveSdkVersion, SdkVersionError } from "@engine/extension-builder/sdkVersion";

let tmp: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "uge-sdkver-"));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** 公開版の SDK（version だけ）が入ったプロジェクトを作る。version が null なら入れない */
async function projectWithSdk(name: string, version: string | null): Promise<string> {
  const root = join(tmp, name);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
  if (version) {
    const sdk = join(root, "node_modules", ...SDK_PACKAGE_NAME.split("/"));
    await mkdir(sdk, { recursive: true });
    await writeFile(
      join(sdk, "package.json"),
      JSON.stringify({
        name: SDK_PACKAGE_NAME,
        version,
        exports: { "./package.json": "./package.json" },
      }),
    );
  }
  return root;
}

describe("resolveSdkVersion", () => {
  it("ワークスペースの中（@engine/sdk）は同梱した SDK_VERSION", async () => {
    const root = join(import.meta.dir, "..", "..", "extensions", "tictactoe");
    expect(await resolveSdkVersion(root)).toBe(SDK_VERSION);
  });

  it("作者のプロジェクトに入っている公開版の SDK の版", async () => {
    expect(await resolveSdkVersion(await projectWithSdk("same", SDK_VERSION))).toBe(SDK_VERSION);
  });

  it("このビルダーで確かめられない（新しい・メジャーが違う）SDK は断る", async () => {
    await expect(resolveSdkVersion(await projectWithSdk("newer", "9.0.0"))).rejects.toBeInstanceOf(
      SdkVersionError,
    );
  });

  it("系列の違う古い SDK（0.1.x。0.x はマイナーが違うと互換でない）は断る", async () => {
    await expect(resolveSdkVersion(await projectWithSdk("older", "0.1.17"))).rejects.toThrow(
      "cannot check an extension written for SDK 0.1.17",
    );
  });

  it("SDK が入っていなければ断る", async () => {
    await expect(resolveSdkVersion(await projectWithSdk("none", null))).rejects.toThrow(
      "is not installed",
    );
  });
});
