// extensions/reversi/ui/assets.ts
//
// 画面が使う音源（ui/assets/sounds/ の ogg か mp3）。ファイルは拡張機能に同梱し、ホストの public には置かない。
// `?url&no-inline` で Vite にファイルとして出力させる（拡張機能のビルダーは Vite の lib モードで、
// 何も付けないと全部を base64 で JS に埋め込むため）。glob のパスは Vite が解釈するので相対で書く。
const sounds = import.meta.glob<string>("./assets/sounds/*.{ogg,mp3}", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

/** 音源の URL（`place` → ui/assets/sounds/place.ogg。無ければ .mp3）。どちらも置いていなければ undefined */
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
