import { describe, expect, it, beforeEach, vi } from "vitest";
import { ref } from "vue";
import { formatRemaining, remainingUntil } from "@/asyncPlay/timeControl";
import {
  handleTurnNotice,
  latestNotice,
  noticeCount,
  notificationPermission,
  onTurnNotice,
  type TurnNotice,
} from "@/asyncPlay/useTurnNotifications";

const t = (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`;

describe("timeControl", () => {
  it("残り時間を日・時間・分・秒に分ける（過ぎていれば 0）", () => {
    const day = 86_400_000;
    expect(remainingUntil(2 * day + 3 * 3_600_000 + 1_500, 0)).toMatchObject({
      days: 2,
      hours: 3,
      minutes: 0,
      seconds: 1,
    });
    // 1 分以上は切り捨て（23:59:59.5 は 23 時間 59 分）、1 分未満は切り上げ
    expect(remainingUntil(day - 500, 0)).toMatchObject({ days: 0, hours: 23, minutes: 59 });
    expect(remainingUntil(1_200, 0)).toMatchObject({ seconds: 2 });
    expect(remainingUntil(0, 5_000)).toMatchObject({ days: 0, seconds: 0, totalMs: 0 });
  });

  it("単位に合わせて表示し、1 分未満は秒", () => {
    expect(formatRemaining(remainingUntil(90_000_000, 0), t)).toBe(
      'common.async_play.remaining_days:{"d":1,"h":1}',
    );
    expect(formatRemaining(remainingUntil(3_660_000, 0), t)).toBe(
      'common.async_play.remaining_hours:{"h":1,"m":1}',
    );
    expect(formatRemaining(remainingUntil(42_000, 0), t)).toBe("42s");
  });
});

describe("handleTurnNotice", () => {
  const notice: TurnNotice = { kind: "turn", gameId: "g1", gameType: "chess", userId: "me" };
  const options = (currentGameId: string | null) => ({
    currentGameId: ref(currentGameId),
    titleOf: () => "title",
    open: vi.fn(),
  });

  beforeEach(() => {
    latestNotice.value = null;
    noticeCount.value = 0;
    notificationPermission.value = "default";
  });

  it("開いていない対局の通知は画面に出し、購読者にも渡す", () => {
    const seen: TurnNotice[] = [];
    const off = onTurnNotice((n) => seen.push(n));
    handleTurnNotice(notice, options("other"));
    off();
    expect(latestNotice.value).toEqual(notice);
    expect(noticeCount.value).toBe(1);
    expect(seen).toEqual([notice]);
  });

  it("開いている対局の通知は画面に出さない", () => {
    handleTurnNotice(notice, options("g1"));
    expect(latestNotice.value).toBeNull();
    expect(noticeCount.value).toBe(0);
  });

  it("許可されていれば OS の通知を出し、クリックでその対局を開く", () => {
    const created: { title: string; onclick?: () => void; close: () => void }[] = [];
    class FakeNotification {
      static permission = "granted";
      onclick?: () => void;
      title: string;
      constructor(title: string) {
        this.title = title;
        created.push(this);
      }
      close() {}
    }
    vi.stubGlobal("Notification", FakeNotification);
    // jsdom は window.focus を実装していない
    const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
    notificationPermission.value = "granted";
    const opts = options(null);
    handleTurnNotice(notice, opts);
    expect(created.map((n) => n.title)).toEqual(["title"]);
    created[0]!.onclick?.();
    expect(opts.open).toHaveBeenCalledWith(notice);
    focus.mockRestore();
    vi.unstubAllGlobals();
  });
});
