import { describe, it, expect, vi } from "vitest";
import { nextTick, ref } from "vue";
import { flushPromises } from "@vue/test-utils";
import type { GameImage } from "@engine/sdk/ui";
import { loadGameImage, useGameImage } from "@/games/gameImages";

describe("loadGameImage", () => {
  it("URL の文字列はそのまま返す", async () => {
    expect(await loadGameImage("/images/icon.png")).toBe("/images/icon.png");
  });

  it("遅延ロードは 1 回だけ読む", async () => {
    const loader = vi.fn(() => Promise.resolve({ default: "data:image/png;base64,AAAA" }));
    expect(await loadGameImage(loader)).toBe("data:image/png;base64,AAAA");
    expect(await loadGameImage(loader)).toBe("data:image/png;base64,AAAA");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("読み込みに失敗したら次に読み直す", async () => {
    const loader = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ default: "/ok.png" });
    await expect(loadGameImage(loader)).rejects.toThrow("network");
    expect(await loadGameImage(loader)).toBe("/ok.png");
  });
});

describe("useGameImage", () => {
  it("未指定なら undefined、遅延ロードは読み終わってから URL になる", async () => {
    const source = ref<GameImage | undefined>();
    const url = useGameImage(() => source.value);
    expect(url.value).toBeUndefined();

    source.value = () => Promise.resolve({ default: "/lazy.png" });
    await nextTick();
    expect(url.value).toBeUndefined();
    await flushPromises();
    expect(url.value).toBe("/lazy.png");

    source.value = "/plain.png";
    await nextTick();
    expect(url.value).toBe("/plain.png");
  });

  it("読み込み中に別の画像に変わったら、古い画像の結果で上書きしない", async () => {
    let resolveSlow!: (m: { default: string }) => void;
    const slow = () => new Promise<{ default: string }>((r) => (resolveSlow = r));
    const source = ref<GameImage | undefined>(slow);
    const url = useGameImage(() => source.value);

    source.value = "/new.png";
    await nextTick();
    resolveSlow({ default: "/old.png" });
    await flushPromises();
    expect(url.value).toBe("/new.png");
  });

  it("読み込みに失敗したら undefined のまま（呼び出し側が emoji にフォールバックする）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = useGameImage(() => () => Promise.reject(new Error("404")));
    await flushPromises();
    expect(url.value).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
