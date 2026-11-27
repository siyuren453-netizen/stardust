import type {
  ProviderUsageLimitsUpdate,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

function sortWindows(
  windows: Iterable<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  return [...windows].toSorted(
    (left, right) =>
      WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id),
  );
}

export function makeUsageLimits(input: {
  readonly checkedAt: string;
  readonly windows: Iterable<ServerProviderUsageWindow>;
}): ServerProviderUsageLimits {
  return { checkedAt: input.checkedAt, windows: sortWindows(input.windows) };
}

export function makeUnavailableUsageLimits(input: {
  readonly checkedAt: string;
  readonly reason: "unsupported" | "probeFailed";
  readonly message?: string;
}): ServerProviderUsageLimits {
  return {
    checkedAt: input.checkedAt,
    windows: [],
    unavailable: {
      reason: input.reason,
      ...(input.message ? { message: input.message } : {}),
    },
  };
}

const VERIFIED_REFRESH_MS = 60_000;

export function applyUsageLimitsUpdate(input: {
  readonly previous: ServerProviderUsageLimits | undefined;
  readonly update: ProviderUsageLimitsUpdate;
  readonly checkedAt: string;
  /** Authoritative live reading: clears a probe failure and keeps the reading time current. */
  readonly verified?: boolean;
}): ServerProviderUsageLimits | undefined {
  const { previous, update } = input;
  const verified = input.verified === true;
  if (
    (update.windows.length === 0 &&
      update.access === undefined &&
      update.canUseCredits === undefined) ||
    previous?.unavailable?.reason === "unsupported"
  ) {
    return previous;
  }
  const merged = new Map(previous?.windows.map((window) => [window.id, window] as const));
  // Codex repeats unchanged limits on token ticks; avoid allocating snapshots for no-ops.
  const access =
    update.access !== undefined &&
    (previous?.access === undefined ||
      Date.parse(input.checkedAt) >= Date.parse(previous.access.checkedAt))
      ? { status: update.access, checkedAt: input.checkedAt }
      : previous?.access;
  const canUseCredits = update.canUseCredits ?? previous?.canUseCredits;
  let changed =
    access?.status !== previous?.access?.status ||
    access?.checkedAt !== previous?.access?.checkedAt ||
    canUseCredits !== previous?.canUseCredits;
  for (const window of update.windows) {
    const existing = merged.get(window.id);
    const next: ServerProviderUsageWindow = {
      ...window,
      usedPercent: clampPercent(window.usedPercent),
      ...(window.resetsAt === undefined && existing?.resetsAt !== undefined
        ? { resetsAt: existing.resetsAt }
        : {}),
      ...(window.windowDurationMins === undefined && existing?.windowDurationMins !== undefined
        ? { windowDurationMins: existing.windowDurationMins }
        : {}),
    };
    if (existing === undefined || !usageWindowEquals(existing, next)) {
      merged.set(window.id, next);
      changed = true;
    }
  }
  if (!changed && previous !== undefined) {
    // A verified reading of unchanged values still proves the numbers are current; refresh the
    // time at most once a minute so repeated responses do not churn snapshots.
    const refresh =
      verified &&
      (previous.unavailable?.reason === "probeFailed" ||
        Date.parse(input.checkedAt) - Date.parse(previous.checkedAt) >= VERIFIED_REFRESH_MS);
    if (!refresh) return previous;
  }
  const unavailable = verified
    ? previous?.unavailable?.reason === "probeFailed"
      ? undefined
      : previous?.unavailable
    : previous === undefined
      ? { reason: "probeFailed" as const }
      : previous.unavailable;
  return {
    ...makeUsageLimits({ checkedAt: input.checkedAt, windows: merged.values() }),
    ...(previous?.resetCredits !== undefined ? { resetCredits: previous.resetCredits } : {}),
    ...(previous?.zeroSpendCap ? { zeroSpendCap: true } : {}),
    ...(access === undefined ? {} : { access }),
    ...(canUseCredits === undefined ? {} : { canUseCredits }),
    ...(unavailable !== undefined ? { unavailable } : {}),
  };
}

function usageWindowEquals(a: ServerProviderUsageWindow, b: ServerProviderUsageWindow): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.label === b.label &&
    a.usedPercent === b.usedPercent &&
    (a.modelIds === b.modelIds ||
      (a.modelIds !== undefined &&
        b.modelIds !== undefined &&
        a.modelIds.length === b.modelIds.length &&
        a.modelIds.every((id, index) => id === b.modelIds?.[index]))) &&
    (a.providerIds === b.providerIds ||
      (a.providerIds !== undefined &&
        b.providerIds !== undefined &&
        a.providerIds.length === b.providerIds.length &&
        a.providerIds.every((id, index) => id === b.providerIds?.[index]))) &&
    a.resetsAt === b.resetsAt &&
    a.windowDurationMins === b.windowDurationMins
  );
}

export function resolveUsageLimitsAfterProbe(input: {
  readonly published: ServerProviderUsageLimits | undefined;
  readonly probed: ServerProviderUsageLimits | undefined;
}): ServerProviderUsageLimits | undefined {
  const { published, probed } = input;
  if (probed?.unavailable?.reason === "probeFailed" && published && !published.unavailable) {
    return published;
  }
  if (published && probed && !published.unavailable && !probed.unavailable) {
    const newerWindows = Date.parse(published.checkedAt) > Date.parse(probed.checkedAt);
    const access =
      published.access &&
      (!probed.access ||
        Date.parse(published.access.checkedAt) > Date.parse(probed.access.checkedAt))
        ? published.access
        : probed.access;
    const canUseCredits = newerWindows
      ? (published.canUseCredits ?? probed.canUseCredits)
      : (probed.canUseCredits ?? published.canUseCredits);
    if (!newerWindows && access === probed.access && canUseCredits === probed.canUseCredits) {
      return probed;
    }
    return {
      ...probed,
      ...(newerWindows ? { checkedAt: published.checkedAt, windows: published.windows } : {}),
      ...(access === undefined ? {} : { access }),
      ...(canUseCredits === undefined ? {} : { canUseCredits }),
    };
  }
  return probed;
}
