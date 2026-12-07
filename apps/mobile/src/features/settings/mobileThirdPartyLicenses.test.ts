import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockManifest } = vi.hoisted(() => ({
  mockManifest: {
    schemaVersion: 1,
    entries: [
      {
        name: "effect",
        kind: "package",
        version: "4.0.0",
        license: "MIT",
        bundles: ["mobile"],
        sourceUrl: "https://effect.website",
        noticeText: "MIT License",
      },
    ],
  },
}));

vi.mock("@t3tools/mobile-third-party-licenses", () => ({
  default: mockManifest,
}));

import {
  __resetMobileThirdPartyLicensesCacheForTests,
  getCachedMobileThirdPartyLicenses,
  loadMobileThirdPartyLicenses,
} from "./mobileThirdPartyLicenses";

describe("mobileThirdPartyLicenses lazy loader", () => {
  beforeEach(() => {
    __resetMobileThirdPartyLicensesCacheForTests();
  });

  it("uses dynamic import instead of static import or synchronous require", () => {
    const source = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./mobileThirdPartyLicenses.ts"),
      "utf8",
    );
    expect(source).toContain('import("@t3tools/mobile-third-party-licenses")');
    expect(source).not.toContain('require("@t3tools/mobile-third-party-licenses")');
    expect(source).not.toMatch(/^\s*import\s+.*@t3tools\/mobile-third-party-licenses/mu);
  });

  it("loads and caches the third-party license manifest on demand", async () => {
    expect(getCachedMobileThirdPartyLicenses()).toBeNull();
    const [first, second] = await Promise.all([
      loadMobileThirdPartyLicenses(),
      loadMobileThirdPartyLicenses(),
    ]);
    expect(first).toBe(second);
    expect(first.entries).toHaveLength(1);
    expect(first.entries[0]?.name).toBe("effect");
    expect(getCachedMobileThirdPartyLicenses()).toBe(first);
  });
});
