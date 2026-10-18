// @vitest-environment node
// LAN のホストの自動発見（mDNS / DNS-SD）
import { describe, expect, it } from "vitest";
import { advertiseHost, discoverHosts, hostFromService } from "./lanDiscovery";

describe("hostFromService", () => {
  it("応答を送ってきたアドレス（同じネットワークのホストのアドレス）を先に使う", () => {
    expect(
      hostFromService({
        name: "takumi",
        port: 47100,
        addresses: ["172.21.128.1", "192.168.1.20"],
        referer: { address: "192.168.1.20", family: "IPv4", port: 5353, size: 100 },
      }),
    ).toEqual({ name: "takumi", url: "http://192.168.1.20:47100/" });
  });

  it("応答元が使えなければ、広告の中の LAN の IPv4（loopback・リンクローカル・IPv6 は使わない）", () => {
    expect(
      hostFromService({
        name: "takumi",
        port: 47100,
        addresses: ["fe80::1", "127.0.0.1", "169.254.1.2", "192.168.1.20"],
      }),
    ).toEqual({ name: "takumi", url: "http://192.168.1.20:47100/" });
  });

  it("応答元が IPv6 なら広告の IPv4 を使う", () => {
    expect(
      hostFromService({
        name: "host",
        port: 47100,
        addresses: ["fe80::1", "10.0.0.5"],
        referer: { address: "fe80::1", family: "IPv6", port: 5353, size: 100 },
      }),
    ).toEqual({ name: "host", url: "http://10.0.0.5:47100/" });
  });

  it("開けないもの（アドレスが無い・ポートが不正）は捨てる", () => {
    expect(hostFromService({ name: "x", port: 47100, addresses: ["fe80::1"] })).toBeUndefined();
    expect(hostFromService({ name: "x", port: 0, addresses: ["192.168.1.2"] })).toBeUndefined();
    expect(hostFromService({ name: "x", port: 70000, addresses: ["192.168.1.2"] })).toBeUndefined();
  });
});

describe("advertiseHost / discoverHosts", () => {
  // 同じマシンの中で広告して探す（マルチキャストを自分でも受け取る）。LAN が無い環境では見つからない
  // ことがあるので、そのときは「見つからなくても例外にならず空で返る」だけを確かめる
  it("広告したホストを見つけ、自分の URL は除ける", async () => {
    const name = `uge-test-${process.pid}-${Date.now()}`;
    const ad = advertiseHost(name, 47123);
    try {
      const hosts = await discoverHosts(2500);
      const mine = hosts.find((h) => h.name === name);
      if (mine) {
        expect(mine.url).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:47123\/$/);
        const excluded = await discoverHosts(2500, { exclude: [mine.url] });
        expect(excluded.some((h) => h.name === name)).toBe(false);
      } else {
        expect(Array.isArray(hosts)).toBe(true);
      }
    } finally {
      await ad.stop();
    }
  }, 15_000);
});
