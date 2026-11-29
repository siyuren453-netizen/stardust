// @effect-diagnostics nodeBuiltinImport:off -- Uses the system resolver and Node's address classifier.
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";

// The IANA special-purpose ranges that are not globally reachable. An IPv6 address must also be
// in global unicast (2000::/3), which leaves out every form that embeds an IPv4 address. Two
// lists, because a list checks an IPv4 address against its IPv4-mapped IPv6 rules too.
const notGlobalV4 = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  notGlobalV4.addSubnet(network, prefix, "ipv4");
}
const globalUnicastV6 = new NodeNet.BlockList();
globalUnicastV6.addSubnet("2000::", 3, "ipv6");
const notGlobalV6 = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  notGlobalV6.addSubnet(network, prefix, "ipv6");
}

const proxyFakeIpV4 = new NodeNet.BlockList();
proxyFakeIpV4.addSubnet("198.18.0.0", 15, "ipv4");

export const isGloballyRoutable = (address: string): boolean => {
  const family = NodeNet.isIP(address);
  if (family === 4) return !notGlobalV4.check(address, "ipv4");
  return (
    family === 6 && globalUnicastV6.check(address, "ipv6") && !notGlobalV6.check(address, "ipv6")
  );
};

// RFC 2544 benchmark subnet commonly assigned by local TUN/Fake-IP proxies (Clash/Mihomo/Sing-box).
export const isProxyFakeIpV4 = (address: string): boolean =>
  NodeNet.isIP(address) === 4 && proxyFakeIpV4.check(address, "ipv4");

export function allAddressesMatch(
  addresses: ReadonlyArray<{ readonly address: string }>,
  isAllowed: (address: string) => boolean,
): boolean {
  return addresses.length > 0 && addresses.every(({ address }) => isAllowed(address));
}

const ALLOWED_LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const BLOCKED_METADATA_HOSTS = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.azure.com",
  "metadata.nic.internal",
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "fd00:ec2::254",
]);

function normalizeHostname(rawHostname: string): string {
  return rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.+$/, "");
}

function isPublicEndpointAddress(address: string): boolean {
  // Both configurable endpoint callers historically deny the entire 192.0.0.0/16 range.
  return isGloballyRoutable(address) && !address.startsWith("192.0.");
}

export function classifyEndpointHost(url: URL) {
  const host = normalizeHostname(url.hostname);
  if (host.length === 0) return { host, kind: "missing" } as const;
  if (ALLOWED_LOOPBACK_HOSTS.has(host)) return { host, kind: "loopback" } as const;
  if (
    BLOCKED_METADATA_HOSTS.has(host) ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    host.endsWith(".localhost")
  ) {
    return { host, kind: "blocked_host" } as const;
  }
  if (NodeNet.isIP(host)) {
    return { host, kind: isPublicEndpointAddress(host) ? "public_ip" : "blocked_ip" } as const;
  }
  return { host, kind: "dns" } as const;
}

export type EgressDnsLookup = (
  hostname: string,
) => Promise<ReadonlyArray<{ readonly address: string; readonly family: number }>>;

export const lookupEgressAddresses: EgressDnsLookup = (hostname) =>
  NodeDnsPromises.lookup(hostname, { all: true, verbatim: true });

function isAllowedEndpointAddress(address: string, allowProxyFakeIp: boolean): boolean {
  if (isPublicEndpointAddress(address)) return true;
  return allowProxyFakeIp && isProxyFakeIpV4(address);
}

export interface CheckEndpointDnsOptions {
  readonly allowProxyFakeIp?: boolean | undefined;
  readonly allowLookupError?: boolean | undefined;
}

export async function checkEndpointDns(
  hostname: string,
  lookup: EgressDnsLookup = lookupEgressAddresses,
  options?: CheckEndpointDnsOptions,
): Promise<"allowed" | "empty" | "blocked" | "failed"> {
  const isSystemLookup = lookup === lookupEgressAddresses;
  const allowProxyFakeIp = options?.allowProxyFakeIp ?? isSystemLookup;
  const allowLookupError = options?.allowLookupError ?? isSystemLookup;
  try {
    const addresses = await lookup(hostname);
    if (addresses.length === 0) {
      return allowLookupError ? "allowed" : "empty";
    }
    return allAddressesMatch(addresses, (address) =>
      isAllowedEndpointAddress(address, allowProxyFakeIp),
    )
      ? "allowed"
      : "blocked";
  } catch {
    return allowLookupError ? "allowed" : "failed";
  }
}
