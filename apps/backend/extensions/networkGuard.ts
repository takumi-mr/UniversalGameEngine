// apps/backend/extensions/networkGuard.ts
//
// 管理画面で足したリポジトリの URL を、サーバーの内側（ループバック・プライベート・リンクローカル・クラウドのメタデータなど）に
// 向けさせない（SSRF）。管理者でも、サーバーから Redis・MongoDB・169.254.169.254 などを探れないようにする。
// ホスト名は DNS で引いて、返ったアドレスのどれかが内側なら断る（リダイレクト先も 1 回ずつ確かめる）。
// 確かめた後に fetch が引き直すので、DNS の答えをすり替える（DNS rebinding）ものは止めきれない。多層防御の 1 つ。
import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const blocked = new BlockList();
// IPv4（RFC 6890 の特別用途のうち、外に出ないもの）
for (const [net, prefix] of [
  ["0.0.0.0", 8], // this network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local（クラウドのメタデータ）
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved・broadcast
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
// IPv6（::ffff:a.b.c.d の IPv4 射影は BlockList が IPv4 の規則で見る）
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b::", 96], // NAT64（中の IPv4 が内側でありうる）
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** 外（インターネット）に出ないアドレスか */
export function isInternalAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true; // アドレスとして読めないものは通さない
  return blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export class InternalAddressError extends Error {
  constructor(host: string) {
    super(`${host} resolves to an internal address`);
    this.name = "InternalAddressError";
  }
}

/** URL のホストが外のアドレスだけに解決されることを確かめる（内側なら InternalAddressError） */
export async function assertPublicHost(url: string): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[(.*)\]$/, "$1");
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isInternalAddress)) {
    throw new InternalAddressError(host);
  }
}
