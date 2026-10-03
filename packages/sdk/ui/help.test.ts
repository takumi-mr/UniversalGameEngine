import { describe, expect, test } from "bun:test";
import type { BaseGameAction, BaseGameState } from "@engine/sdk";
import type { GameHelp } from "@engine/sdk/ui/help";

describe("HelpRoomRule の params", () => {
  // 分岐ごとに params の項目が違っても、戻り値の型を書かずに書ける（型チェックで確かめる）
  const roomRules: NonNullable<GameHelp<BaseGameState, BaseGameAction>["roomRules"]> = (state) => [
    state.status === "PLAYING" ? { key: "a", params: { n: 1 } } : { key: "b", params: { s: "x" } },
  ];

  test("項目の違う params を返せる", () => {
    expect(roomRules({ status: "WAITING" })).toEqual([{ key: "b", params: { s: "x" } }]);
  });
});
