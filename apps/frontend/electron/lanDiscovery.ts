// electron/lanDiscovery.ts
//
// LAN のホストの自動発見（mDNS / DNS-SD）。オフラインモードを LAN に公開したホストが `_uge._tcp` を広告し、
// 別の PC のデスクトップ版が「LAN のホストを探す」で見つけて、そのホストが配る画面を開く。
// ブラウザには mDNS でサービスを探す API が無いので、ブラウザの参加者は今までどおり URL（画面のバーに出る）で開く。
// Electron に依存しない部分をここに置き、単体テストする（lanDiscovery.test.ts）
import { Bonjour, type Service } from "bonjour-service";

/** DNS-SD のサービスの種類（`_uge._tcp.local`） */
export const SERVICE_TYPE = "uge";

/** 見つけたホスト */
export interface LanHost {
  /** 広告している名前（ホストのアカウント名など） */
  name: string;
  /** 画面を開く URL（http://<IPv4>:<port>/） */
  url: string;
}

const isUsableIPv4 = (address: string) =>
  /^\d{1,3}(\.\d{1,3}){3}$/.test(address) &&
  !address.startsWith("127.") &&
  !address.startsWith("169.254.");

/**
 * 見つけたサービスから開く URL を作る。応答を送ってきたアドレス（こちらと同じネットワークにあるホストの
 * アドレス）を先に使い、使えなければ広告の中の IPv4（loopback・リンクローカル以外）。広告にはホストの全部の
 * アダプター（WSL・VPN などの仮想のものも）のアドレスが入るので、先頭が届くとは限らない。
 * IPv6 は使わない（スコープ付きのアドレスは URL にしにくく、LAN では IPv4 で足りる）
 */
export function hostFromService(
  service: Pick<Service, "name" | "port" | "addresses" | "referer">,
): LanHost | undefined {
  if (!Number.isInteger(service.port) || service.port <= 0 || service.port > 65535)
    return undefined;
  const address =
    service.referer && isUsableIPv4(service.referer.address)
      ? service.referer.address
      : (service.addresses ?? []).find(isUsableIPv4);
  if (!address) return undefined;
  return { name: service.name, url: `http://${address}:${service.port}/` };
}

export interface Advertisement {
  stop(): Promise<void>;
}

/** このホストを LAN に広告する（LAN に公開しているあいだ） */
export function advertiseHost(
  name: string,
  port: number,
  bonjour: Bonjour = new Bonjour(),
): Advertisement {
  bonjour.publish({ name, type: SERVICE_TYPE, port, txt: { path: "/", v: "1" } });
  return {
    stop: () =>
      new Promise<void>((resolve) => {
        // 終わるときは「いなくなった」を知らせてから閉じる（他の PC の一覧から消えるように）
        bonjour.unpublishAll(() => bonjour.destroy(() => resolve()));
      }),
  };
}

/**
 * LAN のホストを探す。timeoutMs のあいだに見つかったものを返す（同じ URL は 1 つ）
 * @param exclude 自分の URL（LAN に公開しているホスト自身を一覧に出さない）
 */
export function discoverHosts(
  timeoutMs: number,
  options: { bonjour?: Bonjour; exclude?: readonly string[] } = {},
): Promise<LanHost[]> {
  const bonjour = options.bonjour ?? new Bonjour();
  const found = new Map<string, LanHost>();
  return new Promise((resolve) => {
    const browser = bonjour.find({ type: SERVICE_TYPE }, (service) => {
      const host = hostFromService(service);
      if (host && !options.exclude?.includes(host.url)) found.set(host.url, host);
    });
    setTimeout(() => {
      browser.stop();
      // 渡された bonjour（ホストの広告と共用）は閉じない
      if (!options.bonjour) bonjour.destroy();
      resolve([...found.values()].sort((a, b) => a.name.localeCompare(b.name)));
    }, timeoutMs);
  });
}
