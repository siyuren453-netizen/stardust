import { describe, expect, it, vi } from "@effect/vitest";

import {
  GLIMMER_LATEST_RELEASE_API,
  GLIMMER_RELEASES_PAGE,
  checkGlimmerLatestRelease,
  parseGlimmerLatestRelease,
} from "./glimmerLatestRelease";

describe("glimmer latest release check", () => {
  it("reports a newer release and only trusts this repository's release URL", () => {
    expect(
      parseGlimmerLatestRelease(
        {
          tag_name: "v4.2.0",
          name: "微光 4.2.0",
          html_url: "https://github.com/siyuren453-netizen/stardust/releases/tag/v4.2.0",
          draft: false,
          prerelease: false,
        },
        "4.1.3",
      ),
    ).toEqual({
      kind: "available",
      latestVersion: "4.2.0",
      releaseUrl: "https://github.com/siyuren453-netizen/stardust/releases/tag/v4.2.0",
      releaseName: "微光 4.2.0",
    });
    expect(
      parseGlimmerLatestRelease(
        { tag_name: "v4.2.0", html_url: "https://evil.example/download", draft: false },
        "4.1.0",
      ),
    ).toMatchObject({ kind: "available", releaseUrl: GLIMMER_RELEASES_PAGE });
  });

  it("treats the same or an older release as current and rejects malformed releases", () => {
    expect(parseGlimmerLatestRelease({ tag_name: "v4.2.0" }, "4.2.0")).toEqual({
      kind: "current",
      latestVersion: "4.2.0",
    });
    expect(parseGlimmerLatestRelease({ tag_name: "v4.1.9" }, "4.2.0").kind).toBe("current");
    expect(() => parseGlimmerLatestRelease({ tag_name: "nightly" }, "4.2.0")).toThrow();
    expect(() =>
      parseGlimmerLatestRelease({ tag_name: "v5.0.0", prerelease: true }, "4.2.0"),
    ).toThrow();
  });

  it("queries the GitHub latest release API and surfaces HTTP failures", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe(GLIMMER_LATEST_RELEASE_API);
      return new Response(JSON.stringify({ tag_name: "v4.2.1" }), { status: 200 });
    });
    await expect(checkGlimmerLatestRelease("4.2.0", fetchMock)).resolves.toMatchObject({
      kind: "available",
      latestVersion: "4.2.1",
    });
    const failing = vi.fn(async () => new Response("rate limited", { status: 403 }));
    await expect(checkGlimmerLatestRelease("4.2.0", failing)).rejects.toThrow("HTTP 403");
  });
});
