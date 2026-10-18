import { beforeEach, describe, expect, test } from "bun:test";
import type { BaseGameState } from "@engine/sdk";
import {
  checkRoomEntry,
  createRoomAccess,
  isReplayParticipant,
  isRoomMember,
  PIN_LENGTH,
} from "@engine/backend/store/roomAccess";
import { roomPinLimiter } from "@engine/backend/rateLimiter";
import { ROOM_PIN_RATE_LIMIT } from "@engine/backend/config";

const state = (players: Record<string, string | null>) =>
  ({ status: "WAITING", players, activePlayers: [], version: 0 }) as unknown as BaseGameState;

beforeEach(() => roomPinLimiter.clear());

describe("roomAccess（プライベートの部屋）", () => {
  test("PIN は 6 桁の数字で、作るたびに変わる", () => {
    const pins = new Set(Array.from({ length: 50 }, () => createRoomAccess("owner").pin));
    for (const pin of pins) {
      expect(pin).toMatch(/^\d+$/);
      expect(pin).toHaveLength(PIN_LENGTH);
    }
    expect(pins.size).toBeGreaterThan(40);
  });

  test("公開の部屋・作成者・着席しているプレイヤーは PIN 無しで入れる", () => {
    const access = { pin: "123456", ownerId: "owner" };
    const s = state({ "1": "alice", "-1": null });
    expect(isRoomMember(undefined, s, "anyone")).toBe(true);
    expect(isRoomMember(access, s, "owner")).toBe(true);
    expect(isRoomMember(access, s, "alice")).toBe(true);
    expect(isRoomMember(access, s, "eve")).toBe(false);
    expect(checkRoomEntry(access, s, "alice", undefined)).toBeUndefined();
  });

  test("それ以外の人は PIN が要り、正しい PIN なら入れる", () => {
    const access = { pin: "012345", ownerId: "owner" };
    const s = state({ "1": "owner", "-1": null });
    expect(checkRoomEntry(access, s, "bob", undefined)).toBe("PIN_REQUIRED");
    expect(checkRoomEntry(access, s, "bob", "")).toBe("PIN_REQUIRED");
    expect(checkRoomEntry(access, s, "bob", "999999")).toBe("PIN_INVALID");
    expect(checkRoomEntry(access, s, "bob", "12345")).toBe("PIN_INVALID");
    expect(checkRoomEntry(access, s, "bob", " 012345 ")).toBeUndefined();
  });

  test("PIN を試せる回数はユーザーごと・接続元ごとに限られる（総当たりの抑止）", () => {
    const access = { pin: "000000", ownerId: "owner" };
    const s = state({});
    for (let i = 0; i < ROOM_PIN_RATE_LIMIT; i++) {
      expect(checkRoomEntry(access, s, "eve", "111111", "10.0.0.9")).toBe("PIN_INVALID");
    }
    // 正しい PIN でも、上限に達したら試させない
    expect(checkRoomEntry(access, s, "eve", "000000", "10.0.0.9")).toBe("RATE_LIMITED");
    // 同じ接続元から別のユーザー（ゲストを作り直す）でも止まる
    expect(checkRoomEntry(access, s, "eve2", "000000", "10.0.0.9")).toBe("RATE_LIMITED");
    // 別の接続元・別のユーザーは試せる
    expect(checkRoomEntry(access, s, "carol", "000000", "10.0.0.10")).toBeUndefined();
  });

  test("プライベートのリプレイは、初期状態の席か JOIN で着席したプレイヤーだけ", () => {
    const record = {
      initialState: state({ "1": "solo" }),
      actions: [{ type: "JOIN", playerId: "alice" }, { type: "PLACE" }],
    };
    expect(isReplayParticipant(record, "solo")).toBe(true);
    expect(isReplayParticipant(record, "alice")).toBe(true);
    expect(isReplayParticipant(record, "eve")).toBe(false);
  });
});
