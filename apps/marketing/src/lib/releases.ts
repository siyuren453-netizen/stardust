import { GITHUB_REPOSITORY_URL, MARKETING_REPOSITORY } from "./site";

export const RELEASES_URL = `${GITHUB_REPOSITORY_URL}/releases`;
export const NIGHTLY_RELEASES_URL = `${RELEASES_URL}?q=nightly&expanded=true`;

const LATEST_API_URL = `https://api.github.com/repos/${MARKETING_REPOSITORY}/releases/latest`;
// GitHub's latest endpoint excludes prereleases; the newest nightly comes from the ordered release list.
const PAGE_SIZE = 100;
const LIST_API_URL = `https://api.github.com/repos/${MARKETING_REPOSITORY}/releases?per_page=${PAGE_SIZE}`;
const CACHE_TTL_MS = 5 * 60_000;

export type ReleaseChannel = "stable" | "nightly";

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: ReleaseAsset[];
}

function cacheKey(channel: ReleaseChannel) {
  return `${MARKETING_REPOSITORY}-${channel}-release`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
  return response.json();
}

async function fetchStable(): Promise<Release> {
  return fetchJson(LATEST_API_URL);
}

async function fetchNightly(): Promise<Release> {
  // Do not consume an entire unauthenticated GitHub rate limit if a deployment
  // has never produced a nightly. The page still links to all releases.
  for (let page = 1; page <= 10; page++) {
    const releases = await fetchJson<Release[]>(`${LIST_API_URL}&page=${page}`);
    const nightly = releases.find((release) => release.tag_name?.includes("-nightly."));
    if (nightly) return nightly;
    if (releases.length < PAGE_SIZE) break;
  }
  throw new Error("No nightly release found");
}

const pending = new Map<ReleaseChannel, Promise<Release>>();

export function fetchLatestRelease(channel: ReleaseChannel = "stable"): Promise<Release> {
  const current = pending.get(channel);
  if (current) return current;
  const request = readRelease(channel).finally(() => pending.delete(channel));
  pending.set(channel, request);
  return request;
}

// Results and failures belong to a particular selection, not just its name:
// a user can switch stable → nightly → stable before the first response.
export function createReleaseLoader(fetchRelease = fetchLatestRelease) {
  let selection = 0;
  return async (channel: ReleaseChannel): Promise<Release | undefined> => {
    const current = ++selection;
    try {
      const release = await fetchRelease(channel);
      return current === selection ? release : undefined;
    } catch (error) {
      if (current === selection) throw error;
      return undefined;
    }
  };
}

async function readRelease(channel: ReleaseChannel): Promise<Release> {
  const key = cacheKey(channel);
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const cached = JSON.parse(raw);
      const age = Date.now() - cached.fetchedAt;
      if (
        age >= 0 &&
        age < CACHE_TTL_MS &&
        typeof cached.release?.tag_name === "string" &&
        Array.isArray(cached.release.assets)
      ) {
        return cached.release;
      }
    }
  } catch {
    // Storage may be disabled or contain an incomplete entry.
  }

  const data = channel === "nightly" ? await fetchNightly() : await fetchStable();

  if (data?.assets) {
    try {
      sessionStorage.setItem(key, JSON.stringify({ fetchedAt: Date.now(), release: data }));
    } catch {
      // The current release is usable even when the browser cannot cache it.
    }
  }

  return data;
}
