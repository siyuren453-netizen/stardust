import {
  compareGlimmerVersions,
  normalizeGlimmerVersion,
} from "@t3tools/shared/glimmerReleaseNotes";

export const GLIMMER_REPOSITORY = "siyuren453-netizen/stardust";
export const GLIMMER_LATEST_RELEASE_API = `https://api.github.com/repos/${GLIMMER_REPOSITORY}/releases/latest`;
export const GLIMMER_RELEASES_PAGE = `https://github.com/${GLIMMER_REPOSITORY}/releases/latest`;

export type GlimmerLatestReleaseCheck =
  | { readonly kind: "current"; readonly latestVersion: string }
  | {
      readonly kind: "available";
      readonly latestVersion: string;
      readonly releaseUrl: string;
      readonly releaseName: string | null;
    };

// @effect-diagnostics-next-line extendsNativeError:off -- Plain fetch helper for GitHub releases API outside Effect channels.
export class GlimmerReleaseCheckError extends Error {
  override readonly name = "GlimmerReleaseCheckError";
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export function parseGlimmerLatestRelease(
  value: unknown,
  installedVersion: string,
): GlimmerLatestReleaseCheck {
  const release = record(value);
  const tag = typeof release?.tag_name === "string" ? release.tag_name : "";
  const latestVersion = normalizeGlimmerVersion(tag);
  if (!release || latestVersion === null || release.draft === true || release.prerelease === true) {
    throw new GlimmerReleaseCheckError(`unexpected release ${tag || "(no tag)"}`);
  }
  const installed = normalizeGlimmerVersion(installedVersion);
  if (installed !== null && compareGlimmerVersions(latestVersion, installed) <= 0) {
    return { kind: "current", latestVersion };
  }
  const htmlUrl = typeof release.html_url === "string" ? release.html_url : "";
  return {
    kind: "available",
    latestVersion,
    // Only open GitHub pages for this repository, never an arbitrary URL from the response.
    releaseUrl: htmlUrl.startsWith(`https://github.com/${GLIMMER_REPOSITORY}/`)
      ? htmlUrl
      : GLIMMER_RELEASES_PAGE,
    releaseName: typeof release.name === "string" && release.name.trim() ? release.name : null,
  };
}

export async function checkGlimmerLatestRelease(
  installedVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GlimmerLatestReleaseCheck> {
  const response = await fetchImpl(GLIMMER_LATEST_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) {
    throw new GlimmerReleaseCheckError(`releases/latest HTTP ${response.status}`);
  }
  return parseGlimmerLatestRelease(await response.json(), installedVersion);
}
