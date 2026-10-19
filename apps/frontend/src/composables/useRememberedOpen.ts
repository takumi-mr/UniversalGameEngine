// 折りたためる欄（対局画面の右の欄など）の開閉を、見る人ごとにブラウザに覚えておく。
// 覚えられない（プライベートウィンドウ・ストレージが使えない）ときは既定の開閉で動く
import { ref, watch, type Ref } from "vue";

const STORAGE_PREFIX = "uge.open.";

function read(key: string): boolean | undefined {
  try {
    const value = localStorage.getItem(STORAGE_PREFIX + key);
    return value === "1" ? true : value === "0" ? false : undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, open: boolean): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, open ? "1" : "0");
  } catch {
    // 覚えられなくても開閉はできる
  }
}

/** key ごとの開閉（覚えた値が無ければ defaultOpen） */
export function useRememberedOpen(key: string, defaultOpen: boolean): Ref<boolean> {
  const open = ref(read(key) ?? defaultOpen);
  watch(open, (value) => write(key, value));
  return open;
}
