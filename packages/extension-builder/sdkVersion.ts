// packages/extension-builder/sdkVersion.ts
//
// 拡張機能がどの SDK でビルドされたか（manifest.sdk）を決める。
// - リポジトリの外の作者: プロジェクトに入っている @takumi-mr/uge-sdk の version
// - ワークスペースの中（@engine/sdk を workspace:* で使う extensions/*）: このビルダーが同梱した SDK の SDK_VERSION
// ビルダーはビルドしたものを同梱した SDK で読み込んで確かめるので、作者の SDK がそれより新しい（互換でない）なら断る。
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  isSdkCompatible,
  SDK_PACKAGE_NAME,
  SDK_VERSION,
  SDK_WORKSPACE_NAME,
} from "@engine/sdk/extension/bundle";

/**
 * ブラウザ向けのビルドに含める SDK の下限。盤面は iframe の中で（ホストの Vue を借りずに）動くので、
 * Vue の盤面が自分のアプリと vue-i18n を作れる SDK（0.1.17〜）でなければならない。
 * 0.x はマイナーが違うと互換でない（isSdkCompatible）ので、下限は同梱した SDK と同じ系列（0.2.x）の最初の版にする
 */
export const MIN_BUNDLED_SDK = "0.2.0";

export class SdkVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SdkVersionError";
  }
}

/** root（拡張機能の package.json がある場所）から見た SDK のバージョン */
export async function resolveSdkVersion(root: string): Promise<string> {
  const require = createRequire(join(root, "package.json"));
  let version: string | undefined;
  try {
    const pkg = JSON.parse(
      await readFile(require.resolve(`${SDK_PACKAGE_NAME}/package.json`), "utf8"),
    ) as { version?: string };
    version = pkg.version;
  } catch {
    // 公開版が無ければ、ワークスペースの中の SDK か確かめる
    try {
      require.resolve(SDK_WORKSPACE_NAME);
      return SDK_VERSION;
    } catch {
      throw new SdkVersionError(
        `${SDK_PACKAGE_NAME} is not installed in ${root}. Run \`npm install ${SDK_PACKAGE_NAME}\`.`,
      );
    }
  }
  if (!version) throw new SdkVersionError(`${SDK_PACKAGE_NAME} in ${root} has no version`);
  if (!isSdkCompatible(version, SDK_VERSION)) {
    throw new SdkVersionError(
      `This builder bundles SDK ${SDK_VERSION}, which cannot check an extension written for SDK ${version}. ` +
        `Use a builder that matches the SDK (or install ${SDK_PACKAGE_NAME}@~${SDK_VERSION}).`,
    );
  }
  if (!isSdkCompatible(MIN_BUNDLED_SDK, version)) {
    throw new SdkVersionError(
      `${SDK_PACKAGE_NAME} ${version} cannot run the board in the host's iframe (the browser bundle includes the SDK). ` +
        `Install ${SDK_PACKAGE_NAME}@~${MIN_BUNDLED_SDK} or newer.`,
    );
  }
  return version;
}
