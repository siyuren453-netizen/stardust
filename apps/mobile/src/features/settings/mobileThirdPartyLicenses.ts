import {
  decodeThirdPartyLicenseManifest,
  type ThirdPartyLicenseManifest,
} from "@t3tools/shared/thirdPartyLicenses";

import { m } from "../../i18n/messages";

let cachedManifest: ThirdPartyLicenseManifest | undefined;
let pendingManifest: Promise<ThirdPartyLicenseManifest> | undefined;

export function getCachedMobileThirdPartyLicenses(): ThirdPartyLicenseManifest | null {
  return cachedManifest ?? null;
}

export function loadMobileThirdPartyLicenses(): Promise<ThirdPartyLicenseManifest> {
  if (cachedManifest) return Promise.resolve(cachedManifest);
  pendingManifest ??= import("@t3tools/mobile-third-party-licenses")
    .then((mod) => {
      const generatedManifest: unknown =
        mod && typeof mod === "object" && "default" in mod ? mod.default : mod;
      cachedManifest = decodeThirdPartyLicenseManifest(generatedManifest, m);
      return cachedManifest;
    })
    .catch((error) => {
      pendingManifest = undefined;
      throw error;
    });
  return pendingManifest;
}

export function __resetMobileThirdPartyLicensesCacheForTests(): void {
  cachedManifest = undefined;
  pendingManifest = undefined;
}
