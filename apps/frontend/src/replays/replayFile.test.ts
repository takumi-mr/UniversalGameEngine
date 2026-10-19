import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchReplayRecord,
  handOffRecord,
  parseReplayFile,
  REPLAY_FILE_SUFFIX,
  ReplayLoadError,
  replayFileName,
  takeHandedOffRecord,
  type AnyGameRecord,
} from "@/replays/replayFile";

const record = {
  gameId: "5d786e29-eb51-44be-b8d3-12f09b08296e",
  gameType: "tictactoe",
  rulesVersion: "1.0.0",
  initialState: { status: "WAITING", players: {}, activePlayers: [], version: 0 },
  actions: [
    { type: "JOIN", playerId: "a" },
    { type: "PLACE", index: 4 },
  ],
  serverSeedHash: "h",
  clientSeed: "c",
  finalServerSeed: "s",
} as unknown as AnyGameRecord;

afterEach(() => vi.unstubAllGlobals());

describe("replayFileName", () => {
  it("ゲーム・日時・記録の ID の先頭で名前を作る", () => {
    const name = replayFileName(record, "tictactoe", new Date(2026, 9, 19, 8, 5));
    expect(name).toBe(`tictactoe-20261019-0805-5d786e29${REPLAY_FILE_SUFFIX}`);
  });

  it("ファイル名に使えない文字は落とす", () => {
    const odd = { ...record, gameId: "../x y", gameType: "a/b" } as AnyGameRecord;
    expect(replayFileName(odd, "x", new Date(2026, 0, 1))).toBe(
      `ab-20260101-0000-xy${REPLAY_FILE_SUFFIX}`,
    );
  });
});

describe("parseReplayFile", () => {
  it("保存したファイル（記録の JSON）を読める", () => {
    expect(parseReplayFile(JSON.stringify(record))).toEqual(record);
  });

  it("記録の形でないものは INVALID_FILE", () => {
    for (const text of [
      "not json",
      "[]",
      JSON.stringify({ actions: [] }),
      JSON.stringify({ initialState: {}, actions: [{}] }),
      JSON.stringify({ initialState: {}, actions: [], gameType: 3 }),
      // 分岐の書き出し（別の形式）
      JSON.stringify({ mainlineLength: 3, branches: [] }),
    ]) {
      expect(() => parseReplayFile(text)).toThrow(ReplayLoadError);
    }
  });
});

describe("fetchReplayRecord", () => {
  const stubFetch = (status: number, body: unknown) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    });
    return calls;
  };

  it("トークンを付けて GET /replays/:id を取る", async () => {
    const calls = stubFetch(200, record);
    expect(await fetchReplayRecord("room-1", "tok")).toEqual(record);
    expect(calls[0]!.url).toMatch(/\/replays\/room-1$/);
    expect(new Headers(calls[0]!.init?.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("無い（片付けられた・対局中）は NOT_FOUND、版が合わないは INCOMPATIBLE", async () => {
    stubFetch(404, {});
    await expect(fetchReplayRecord("gone", "tok")).rejects.toMatchObject({ code: "NOT_FOUND" });
    stubFetch(409, { recordedVersion: "1.0.0", installedVersion: "2.0.0" });
    await expect(fetchReplayRecord("old", "tok")).rejects.toMatchObject({
      code: "INCOMPATIBLE",
      params: { recorded: "1.0.0", installed: "2.0.0" },
    });
    stubFetch(500, {});
    await expect(fetchReplayRecord("x", "tok")).rejects.toMatchObject({ code: "FAILED" });
  });
});

describe("handOffRecord", () => {
  it("別のゲームの画面へ渡した記録は 1 回だけ受け取れる", () => {
    handOffRecord("chess", record);
    expect(takeHandedOffRecord("reversi")).toBeUndefined();
    expect(takeHandedOffRecord("chess")).toBe(record);
    expect(takeHandedOffRecord("chess")).toBeUndefined();
  });
});
