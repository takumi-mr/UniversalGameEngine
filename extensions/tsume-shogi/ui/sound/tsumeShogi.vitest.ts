// extensions/tsume-shogi/ui/sound/tsumeShogi.vitest.ts
// 詰将棋の効果音: 攻め方の手で 1 回、玉方の応手が続けば遅らせてもう 1 回。戻す・やり直すでは鳴らさない。
import { describe, it, expect } from "vitest";
import type { SoundContext } from "@engine/sdk/ui";
import type { TsumeState } from "@engine/ext-tsume-shogi/rules/TsumeShogiRuleset";
import profile from "@engine/ext-tsume-shogi/ui/sound/tsumeShogi";

const ctx: SoundContext = { myPlayerId: "me", mode: "live" };
const withRecord = (record: string[]) => ({ record }) as unknown as TsumeState;

describe("詰将棋の効果音", () => {
  it("攻め方の手と玉方の応手で 2 回（応手は遅らせる）、詰めた手だけなら 1 回", () => {
    const prev = withRecord([]);
    expect(
      profile.onAction!({ type: "DROP", piece: 5, to: 17 }, prev, withRecord(["G*1b"]), ctx),
    ).toEqual(["place"]);
    const cues = profile.onAction!(
      { type: "MOVE", from: 25, to: 17 },
      prev,
      withRecord(["2c1b", "1a2a"]),
      ctx,
    );
    expect(cues).toEqual(["place", { key: "place", delayMs: 350 }]);
  });

  it("戻す・やり直すでは鳴らさない", () => {
    expect(
      profile.onAction!({ type: "UNDO" }, withRecord(["a", "b"]), withRecord([]), ctx),
    ).toBeUndefined();
  });
});
