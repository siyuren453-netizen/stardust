import { describe, expect, it, vi } from "vite-plus/test";

import {
  checkEndpointDns,
  isGloballyRoutable,
  isProxyFakeIpV4,
  type EgressDnsLookup,
} from "./egress.ts";

describe("egress TUN Fake-IP & SSRF guards", () => {
  it("classifies RFC 2544 198.18.0.0/15 IPv4 addresses as proxy Fake-IPs without weakening isGloballyRoutable", () => {
    for (const fakeIp of [
      "198.18.0.0",
      "198.18.0.1",
      "198.18.128.42",
      "198.18.255.255",
      "198.19.0.1",
      "198.19.255.255",
    ]) {
      expect(isProxyFakeIpV4(fakeIp), `expected Fake-IP: ${fakeIp}`).toBe(true);
      expect(isGloballyRoutable(fakeIp), `expected non-global: ${fakeIp}`).toBe(false);
    }

    for (const nonFakeIp of [
      "198.17.255.255",
      "198.20.0.0",
      "198.51.100.1",
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "::ffff:198.18.0.1",
      "198.18.999.1",
      "not-an-ip",
    ]) {
      expect(isProxyFakeIpV4(nonFakeIp), `expected non-Fake-IP: ${nonFakeIp}`).toBe(false);
    }
  });

  it("keeps strict behavior by default when a custom dnsLookup is provided", async () => {
    const fakeIpLookup: EgressDnsLookup = async () => [{ address: "198.18.0.12", family: 4 }];
    const emptyLookup: EgressDnsLookup = async () => [];
    const failingLookup: EgressDnsLookup = async () => {
      throw new Error("ENOTFOUND");
    };
    const publicLookup: EgressDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

    await expect(checkEndpointDns("api.openai.com", publicLookup)).resolves.toBe("allowed");
    await expect(checkEndpointDns("api.openai.com", fakeIpLookup)).resolves.toBe("blocked");
    await expect(checkEndpointDns("api.openai.com", emptyLookup)).resolves.toBe("empty");
    await expect(checkEndpointDns("api.openai.com", failingLookup)).resolves.toBe("failed");
  });

  it("allows 198.18.0.0/15 Fake-IPs when allowProxyFakeIp is enabled while strictly blocking private, loopback, and metadata IPs", async () => {
    for (const allowedAddresses of [
      [{ address: "198.18.0.1", family: 4 }],
      [{ address: "198.19.255.254", family: 4 }],
      [
        { address: "198.18.0.15", family: 4 },
        { address: "93.184.216.34", family: 4 },
      ],
    ]) {
      await expect(
        checkEndpointDns("api.openai.com", async () => allowedAddresses, {
          allowProxyFakeIp: true,
        }),
      ).resolves.toBe("allowed");
    }

    for (const blockedIp of [
      "127.0.0.1",
      "127.0.0.2",
      "::1",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "169.254.170.2",
      "100.100.100.200",
      "fd00:ec2::254",
      "::ffff:127.0.0.1",
      "::ffff:198.18.0.1",
      "198.51.100.1",
    ]) {
      const family = blockedIp.includes(":") ? 6 : 4;
      await expect(
        checkEndpointDns("api.example.com", async () => [{ address: blockedIp, family }], {
          allowProxyFakeIp: true,
          allowLookupError: true,
        }),
        `expected blocked: ${blockedIp}`,
      ).resolves.toBe("blocked");

      await expect(
        checkEndpointDns(
          "api.example.com",
          async () => [
            { address: "198.18.0.1", family: 4 },
            { address: blockedIp, family },
          ],
          { allowProxyFakeIp: true, allowLookupError: true },
        ),
        `expected mixed blocked: ${blockedIp}`,
      ).resolves.toBe("blocked");
    }
  });

  it("tolerates DNS lookup failures and empty results when allowLookupError is enabled", async () => {
    const emptyLookup = vi.fn<EgressDnsLookup>(async () => []);
    const failingLookup = vi.fn<EgressDnsLookup>(async () => {
      throw new Error("EAI_AGAIN");
    });

    await expect(
      checkEndpointDns("proxy-only.example.com", emptyLookup, {
        allowProxyFakeIp: true,
        allowLookupError: true,
      }),
    ).resolves.toBe("allowed");

    await expect(
      checkEndpointDns("proxy-only.example.com", failingLookup, {
        allowProxyFakeIp: true,
        allowLookupError: true,
      }),
    ).resolves.toBe("allowed");

    expect(emptyLookup).toHaveBeenCalledWith("proxy-only.example.com");
    expect(failingLookup).toHaveBeenCalledWith("proxy-only.example.com");
  });
});
