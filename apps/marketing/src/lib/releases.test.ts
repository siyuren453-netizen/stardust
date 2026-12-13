import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createReleaseLoader, fetchLatestRelease, RELEASES_URL, type Release } from "./releases";
import { GITHUB_REPOSITORY_URL, MARKETING_REPOSITORY } from "./site";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchLatestRelease", () => {
  const release = { tag_name: "v2", assets: [], html_url: "/v2", published_at: "2026-01-01" };

  it("uses the branded site repository for the API, cache and fallback", async () => {
    const getItem = vi.fn(() => null);
    vi.stubGlobal("sessionStorage", { getItem, setItem: vi.fn() });
    const fetch = vi.fn(async () => Response.json(release));
    vi.stubGlobal("fetch", fetch);
    await fetchLatestRelease();
    expect(fetch).toHaveBeenCalledWith(
      `https://api.github.com/repos/${MARKETING_REPOSITORY}/releases/latest`,
    );
    expect(getItem).toHaveBeenCalledWith(`${MARKETING_REPOSITORY}-stable-release`);
    expect(RELEASES_URL).toBe(`${GITHUB_REPOSITORY_URL}/releases`);
  });

  it("coalesces in-flight requests per channel and clears them even after rejection", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json(release));
    vi.stubGlobal("fetch", fetch);
    const first = fetchLatestRelease();
    expect(fetchLatestRelease("stable")).toBe(first);
    await expect(first).rejects.toThrow("offline");
    await expect(fetchLatestRelease()).resolves.toEqual(release);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("ignores stale success and failure after stable → nightly → stable", async () => {
    const first = Promise.withResolvers<Release>();
    const second = Promise.withResolvers<Release>();
    const load = createReleaseLoader(
      vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockResolvedValueOnce(release)
        .mockRejectedValueOnce(new Error("latest failed")),
    );
    const before = load("stable");
    const nightly = load("nightly");
    await expect(load("stable")).resolves.toEqual(release);
    second.resolve({ ...release, tag_name: "v1-nightly.9" });
    first.reject(new Error("stale failure"));
    await expect(before).resolves.toBeUndefined();
    await expect(nightly).resolves.toBeUndefined();
    await expect(load("stable")).rejects.toThrow("latest failed");
  });

  it("uses a fresh release until its cache expires", async () => {
    let cached = "";
    vi.stubGlobal("sessionStorage", {
      getItem: () => cached,
      setItem: (_key: string, value: string) => {
        cached = value;
      },
    });
    const fetch = vi.fn(async () => Response.json(release));
    vi.stubGlobal("fetch", fetch);
    using now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    await fetchLatestRelease();
    await expect(fetchLatestRelease()).resolves.toEqual(release);
    expect(fetch).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_300_000);
    await fetchLatestRelease();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["{", JSON.stringify({ fetchedAt: 0, release })])(
    "refetches unusable cache entries",
    async (cached) => {
      vi.stubGlobal("sessionStorage", {
        getItem: () => cached,
        setItem: () => {
          throw new Error("full");
        },
      });
      vi.stubGlobal("fetch", async () => Response.json(release));
      await expect(fetchLatestRelease()).resolves.toEqual(release);
    },
  );

  it("finds a nightly on the second page when browser storage is disabled", async () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("disabled");
      },
    });
    const nightly = { ...release, tag_name: "v2-nightly.1" };
    const fetchPage = vi.fn(async (url: string) =>
      Response.json(
        new URL(url).searchParams.get("page") === "2"
          ? [nightly]
          : Array.from({ length: 100 }, () => release),
      ),
    );
    vi.stubGlobal("fetch", fetchPage);
    await expect(fetchLatestRelease("nightly")).resolves.toEqual(nightly);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("rejects a GitHub API error response instead of returning it as a release", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("fetch", async () =>
      Response.json({ message: "API rate limit exceeded" }, { status: 403 }),
    );

    await expect(fetchLatestRelease("stable")).rejects.toThrow("403");
  });
});
