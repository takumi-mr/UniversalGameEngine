// extensions/chess/ui/assets.ts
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

/** モデル（`king` → ui/assets/models/king.glb）を読み込む。無ければ reject（呼び出し側が代用の形を出す） */
export function loadGltf(loader: GLTFLoader, name: string): Promise<GLTF> {
  const url = models[`./assets/models/${name}.glb`];
  return url ? loader.loadAsync(url) : Promise.reject(new Error(`model not found: ${name}.glb`));
}
