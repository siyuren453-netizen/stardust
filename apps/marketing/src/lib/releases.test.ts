import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { fetchLatestRelease } from "./releases";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchLatestRelease", () => {
  const release = { tag_name: "v2", assets: [], html_url: "/v2", published_at: "2026-01-01" };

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
