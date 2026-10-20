import { describe, expect, test } from "bun:test";
import {
  assertPublicHost,
  InternalAddressError,
  isInternalAddress,
} from "@engine/backend/extensions/networkGuard";

describe("networkGuard", () => {
  test("内側のアドレス", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "64:ff9b::a00:1",
      "not-an-address",
    ]) {
      expect(isInternalAddress(address)).toBe(true);
    }
  });

  test("外のアドレス", () => {
    for (const address of [
      "8.8.8.8",
      "1.1.1.1",
      "172.32.0.1",
      "185.199.108.153",
      "2606:4700:4700::1111",
      "::ffff:8.8.8.8",
    ]) {
      expect(isInternalAddress(address)).toBe(false);
    }
  });

  test("URL のホスト（IP の直書き・IPv6 の角括弧・localhost）", async () => {
    await expect(assertPublicHost("http://127.0.0.1:3000/x")).rejects.toThrow(InternalAddressError);
    await expect(assertPublicHost("http://[::1]/x")).rejects.toThrow(InternalAddressError);
    await expect(assertPublicHost("http://localhost/x")).rejects.toThrow(InternalAddressError);
    await expect(assertPublicHost("https://8.8.8.8/x")).resolves.toBeUndefined();
    await expect(assertPublicHost("https://[2606:4700:4700::1111]/x")).resolves.toBeUndefined();
  });
});
