import { EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";

/**
 * Whether the last finished limits refresh for an environment failed. Not kept
 * alive: the limits view mounts it, and leaving the view forgets old failures.
 */
const limitsRefreshFailedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(false).pipe(Atom.withLabel(`mobile:limits-refresh-failed:${environmentId}`)),
);

const limitsRefreshingAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(false).pipe(Atom.withLabel(`mobile:limits-refreshing:${environmentId}`)),
);

const limitsLastRefreshedAtAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make<number | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`mobile:limits-last-refreshed-at:${environmentId}`),
  ),
);

export async function refreshEnvironmentLimits(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  options: { readonly automatic?: boolean } = {},
): Promise<boolean> {
  // One refresh runs per environment at a time, so results land in the order
  // they were started and the newest outcome always wins.
  registry.set(limitsRefreshingAtom(environmentId), true);
  const quotaOnly =
    registry.get(environmentServerConfigsAtom).get(environmentId)?.environment.capabilities
      .usageLimitsRefresh === true;
  try {
    const result = await refreshUsageLimits(
      environmentId,
      () =>
        runAtomCommand(
          registry,
          quotaOnly ? serverEnvironment.refreshUsageLimits : serverEnvironment.refreshProviders,
          { environmentId, input: {} },
          { reportFailure: false },
        ),
      options.automatic,
    );
    if (result === undefined) return true;
    const failed = result._tag === "Failure";
    registry.set(limitsRefreshFailedAtom(environmentId), failed);
    if (!failed) {
      registry.set(limitsLastRefreshedAtAtom(environmentId), Date.now());
    }
    return !failed;
  } finally {
    registry.set(limitsRefreshingAtom(environmentId), false);
  }
}

// Mounting starts an automatic refresh, which refreshUsageLimits throttles to
// one every few minutes per environment.
const limitsAutoRefreshAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    void refreshEnvironmentLimits(get.registry, environmentId, { automatic: true });
  }).pipe(Atom.withLabel(`mobile:limits-auto-refresh:${environmentId}`)),
);

export function environmentIdsKey(environmentIds: Iterable<EnvironmentId>): string {
  return [...environmentIds].sort().join(",");
}

function splitEnvironmentIds(key: string): EnvironmentId[] {
  return key === "" ? [] : key.split(",").map((id) => EnvironmentId.make(id));
}

/** Keyed by a sorted, comma-joined id list so equal selections share one atom. */
export const limitsAutoRefreshSetAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    for (const environmentId of splitEnvironmentIds(environmentIds)) {
      get(limitsAutoRefreshAtom(environmentId));
    }
  }),
);

export const limitsRefreshFailuresAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    splitEnvironmentIds(environmentIds).filter((environmentId) =>
      get(limitsRefreshFailedAtom(environmentId)),
    ),
  ),
);

export const limitsRefreshingAnyAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    splitEnvironmentIds(environmentIds).some((environmentId) =>
      get(limitsRefreshingAtom(environmentId)),
    ),
  ),
);

export const limitsLatestRefreshedAtAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    let latest: number | null = null;
    for (const environmentId of splitEnvironmentIds(environmentIds)) {
      const value = get(limitsLastRefreshedAtAtom(environmentId));
      if (value !== null && (latest === null || value > latest)) {
        latest = value;
      }
    }
    return latest;
  }),
);
