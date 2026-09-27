import { ref, watch, type Ref } from "vue";
import type { GameImage } from "@engine/sdk/ui";

// 拡張機能の画像（ui.icon / ui.background）を URL にする。遅延ロードは 1 回だけ読んで使い回す
const cache = new Map<GameImage, Promise<string>>();

/** 画像の URL。遅延ロードに失敗したら reject（次に呼ばれたときに読み直す） */
export function loadGameImage(image: GameImage): Promise<string> {
  if (typeof image === "string") return Promise.resolve(image);
  let url = cache.get(image);
  if (!url) {
    url = image().then((m) => m.default);
    url.catch(() => cache.delete(image));
    cache.set(image, url);
  }
  return url;
}

/**
 * 画像の URL を返す ref。読み込み中・失敗・未指定なら undefined（呼び出し側は emoji などにフォールバックする）。
 * source が変わったら読み直す
 */
export function useGameImage(source: () => GameImage | undefined): Ref<string | undefined> {
  const url = ref<string>();
  watch(
    source,
    (image) => {
      url.value = typeof image === "string" ? image : undefined;
      if (!image || typeof image === "string") return;
      loadGameImage(image).then(
        (loaded) => {
          // 読み込み中に別の画像に変わっていたら捨てる
          if (source() === image) url.value = loaded;
        },
        (err: unknown) => console.warn("[gameImages] failed to load a game image:", err),
      );
    },
    { immediate: true },
  );
  return url;
}
