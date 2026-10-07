// extensions/mahjong/ui/assets.ts
//
// 画面が使うファイル（ui/assets/ の 3D モデル）。ファイルは拡張機能に同梱し、ホストの public には置かない。
// `?url&no-inline` で Vite にファイルとして出力させる（拡張機能のビルダーは Vite の lib モードで、
// 何も付けないと全部を base64 で JS に埋め込むため）。glob のパスは Vite が解釈するので相対で書く。
import type { GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const models = import.meta.glob<string>("./assets/models/*.glb", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

/** モデル（`1m` → ui/assets/models/1m.glb）を読み込む。無ければ reject（呼び出し側が代用の形を出す） */
export function loadGltf(loader: GLTFLoader, name: string): Promise<GLTF> {
  const url = models[`./assets/models/${name}.glb`];
  return url ? loader.loadAsync(url) : Promise.reject(new Error(`model not found: ${name}.glb`));
}

const sounds = import.meta.glob<string>("./assets/sounds/*.{ogg,mp3}", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

/** 音源の URL（`deal` → ui/assets/sounds/deal.ogg。無ければ .mp3）。どちらも置いていなければ undefined */
export function soundUrl(name: string): string | undefined {
  return sounds[`./assets/sounds/${name}.ogg`] ?? sounds[`./assets/sounds/${name}.mp3`];
}

/** 音源を置いてある定義だけを残す（無い音は鳴らさない） */
export function bundledSounds<D extends { src?: string }>(
  defs: Record<string, D>,
): Record<string, D & { src: string }> {
  const result: Record<string, D & { src: string }> = {};
  for (const [key, def] of Object.entries(defs)) {
    if (def.src) result[key] = { ...def, src: def.src };
  }
  return result;
}
