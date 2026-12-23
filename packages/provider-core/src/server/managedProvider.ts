import {
  DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL,
  type ServerProvider,
  ServerSettingsError,
} from "@t3tools/contracts";
import { resolveServerBackgroundActivitySettings } from "@t3tools/shared/backgroundActivitySettings";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";

import * as ProviderHost from "./ProviderHost.ts";
import {
  applyUsageLimitsUpdate,
  makeUsageLimits,
  resolveUsageLimitsAfterProbe,
} from "./usageLimits.ts";
import type { ManagedServerProvider } from "./snapshot.ts";

interface ProviderSnapshotState {
  readonly snapshot: ServerProvider;
  readonly enrichedCatalog: Partial<Pick<ServerProvider, "models" | "skills" | "slashCommands">>;
  readonly enrichmentGeneration: number;
  // null preserves an explicitly cleared plan across probes and enrichment.
  readonly usageAuthLabel: string | null | undefined;
  readonly checked: boolean;
}

function withUsageLimits(
  snapshot: ServerProvider,
  usageLimits: ServerProvider["usageLimits"],
): ServerProvider {
  if (snapshot.usageLimits === usageLimits) {
    return snapshot;
  }
  const { usageLimits: _previous, ...rest } = snapshot;
  return usageLimits ? { ...rest, usageLimits } : rest;
}

function authIdentityChanged(
  previous: ServerProvider["auth"],
  next: ServerProvider["auth"],
): boolean {
  return (
    previous.status !== next.status ||
    previous.email?.toLowerCase() !== next.email?.toLowerCase() ||
    previous.workspaceId !== next.workspaceId
  );
}

const FAILED_CHECK_RECHECK_DELAY = "30 seconds";
// Provider model catalogs change at hour-scale. Avoid re-fetching them more often than this.
const SNAPSHOT_ENRICHMENT_COOLDOWN = Duration.minutes(30);

/**
 * True inside a `checkProvider` whose failure over a ready provider is discarded for a recheck.
 * A provider that also records check results in its own state must leave that failure out of it.
 */
export const DeferringFailedCheck = Context.Reference<boolean>("t3/provider/DeferringFailedCheck", {
  defaultValue: () => false,
});

export const makeManagedServerProvider = Effect.fn("makeManagedServerProvider")(function* <
  Settings,
>(input: {
  readonly resolveMaintenance: ManagedServerProvider["resolveMaintenance"];
  readonly getSettings: Effect.Effect<Settings, ServerSettingsError>;
  readonly streamSettings: Stream.Stream<Settings>;
  readonly haveSettingsChanged: (previous: Settings, next: Settings) => boolean;
  readonly initialSnapshot: (settings: Settings) => Effect.Effect<ServerProvider>;
  readonly checkProvider: Effect.Effect<ServerProvider, ServerSettingsError>;
  readonly checkUsageLimits?: Effect.Effect<ServerProvider["usageLimits"]>;
  readonly invalidateUsageCache?: Effect.Effect<void>;
  readonly enrichSnapshot?: (input: {
    readonly settings: Settings;
    readonly snapshot: ServerProvider;
    readonly getSnapshot: Effect.Effect<ServerProvider>;
    readonly publishSnapshot: (snapshot: ServerProvider) => Effect.Effect<void>;
  }) => Effect.Effect<void>;
  readonly refreshInterval?: Duration.Input;
  readonly refreshOnInterval?: boolean | ((snapshot: ServerProvider) => boolean);
  readonly checkProviderOnSettingsChange?: (previous: Settings, next: Settings) => boolean;
}): Effect.fn.Return<
  ManagedServerProvider,
  ServerSettingsError,
  Scope.Scope | ProviderHost.ProviderHost
> {
  const host = yield* ProviderHost.ProviderHost;
  const refreshSemaphore = yield* Semaphore.make(1);
  const usageRefreshQueued = yield* Ref.make<symbol | null>(null);
  const changesPubSub = yield* Effect.acquireRelease(
    PubSub.unbounded<ServerProvider>(),
    PubSub.shutdown,
  );
  const initialSettings = yield* input.getSettings;
  const initialSnapshot = yield* input.initialSnapshot(initialSettings);
  const snapshotStateRef = yield* Ref.make<ProviderSnapshotState>({
    snapshot: initialSnapshot,
    enrichedCatalog: {},
    enrichmentGeneration: 0,
    usageAuthLabel: undefined,
    checked: false,
  });
  const settingsRef = yield* Ref.make(initialSettings);
  const recheckPendingRef = yield* Ref.make(false);
  const enrichmentFiberRef = yield* Ref.make<Fiber.Fiber<void, unknown> | null>(null);
  const lastSuccessfulEnrichmentAtRef = yield* Ref.make<number | null>(null);
  const scope = yield* Effect.scope;

  const hasRunningEnrichment = Effect.fnUntraced(function* () {
    const fiber = yield* Ref.get(enrichmentFiberRef);
    if (fiber === null) return false;
    if (fiber.pollUnsafe() === undefined) return true;
    yield* Ref.set(enrichmentFiberRef, null);
    return false;
  });

  const publishEnrichedSnapshot = Effect.fn("publishEnrichedSnapshot")(function* (
    generation: number,
    nextSnapshot: ServerProvider,
  ) {
    const snapshotToPublish = yield* Ref.modify(snapshotStateRef, (state) => {
      if (state.enrichmentGeneration !== generation) {
        return [null, state] as const;
      }
      // Enrichment must not revert usage updates newer than its input snapshot,
      // unless the snapshot cleared authentication.
      const merged = withUsageLimits(
        state.usageAuthLabel === undefined
          ? nextSnapshot
          : {
              ...nextSnapshot,
              auth: { ...nextSnapshot.auth, label: state.usageAuthLabel ?? undefined },
            },
        nextSnapshot.auth.status === "unauthenticated"
          ? nextSnapshot.usageLimits
          : state.snapshot.usageLimits,
      );
      if (Equal.equals(state.snapshot, merged)) {
        return [null, state] as const;
      }
      const enrichedCatalog = {
        ...state.enrichedCatalog,
        ...(!Equal.equals(merged.models, state.snapshot.models) ? { models: merged.models } : {}),
        ...(!Equal.equals(merged.skills, state.snapshot.skills) ? { skills: merged.skills } : {}),
        ...(!Equal.equals(merged.slashCommands, state.snapshot.slashCommands)
          ? { slashCommands: merged.slashCommands }
          : {}),
      };
      return [merged, { ...state, snapshot: merged, enrichedCatalog }] as const;
    });
    if (snapshotToPublish === null) {
      return;
    }
    yield* PubSub.publish(changesPubSub, snapshotToPublish);
  });

  const restartSnapshotEnrichment = Effect.fn("restartSnapshotEnrichment")(function* (
    settings: Settings,
    snapshot: ServerProvider,
    generation: number,
    options?: { readonly forceRestart?: boolean; readonly bypassCooldown?: boolean },
  ) {
    if (options?.forceRestart === true) {
      const previousFiber = yield* Ref.getAndSet(enrichmentFiberRef, null);
      if (previousFiber !== null && previousFiber.pollUnsafe() === undefined) {
        yield* Fiber.interrupt(previousFiber).pipe(Effect.ignore);
      }
      yield* Ref.set(lastSuccessfulEnrichmentAtRef, null);
    } else if (yield* hasRunningEnrichment()) {
      return;
    }
    if (!input.enrichSnapshot || !snapshot.enabled) {
      return;
    }
    const lastSuccessfulAt = yield* Ref.get(lastSuccessfulEnrichmentAtRef);
    if (
      options?.bypassCooldown !== true &&
      lastSuccessfulAt !== null &&
      (yield* Clock.currentTimeMillis) - lastSuccessfulAt <
        Duration.toMillis(SNAPSHOT_ENRICHMENT_COOLDOWN)
    ) {
      return;
    }

    const enrichment = input
      .enrichSnapshot({
        settings,
        snapshot,
        getSnapshot: Ref.get(snapshotStateRef).pipe(Effect.map((state) => state.snapshot)),
        publishSnapshot: (nextSnapshot) => publishEnrichedSnapshot(generation, nextSnapshot),
      })
      .pipe(
        Effect.tap(() =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Ref.set(lastSuccessfulEnrichmentAtRef, now),
          ),
        ),
        Effect.ignoreCause({ log: true }),
      );
    const fiber = yield* Effect.forkIn(enrichment, scope);

    yield* Ref.set(enrichmentFiberRef, fiber);
  });

  const applySnapshotBase = Effect.fn("applySnapshot")(function* (
    nextSettings: Settings,
    options?: {
      readonly forceRefresh?: boolean;
      readonly deferFailure?: boolean;
      readonly detectSettingsChange?: boolean;
    },
  ) {
    const previousSettings = yield* Ref.get(settingsRef);
    const settingsChanged =
      options?.detectSettingsChange === true || options?.forceRefresh !== true
        ? input.haveSettingsChanged(previousSettings, nextSettings)
        : false;
    // Nothing watches credential files, so any settings apply rechecks a failed sign-in.
    const { snapshot: currentSnapshot } = yield* Ref.get(snapshotStateRef);
    const forceRefresh =
      options?.forceRefresh === true ||
      (currentSnapshot.enabled && currentSnapshot.auth.status === "unauthenticated");
    const enrichmentRunning = yield* hasRunningEnrichment();
    if (!forceRefresh && !settingsChanged) {
      yield* Ref.set(settingsRef, nextSettings);
      return yield* Ref.get(snapshotStateRef).pipe(Effect.map((state) => state.snapshot));
    }

    if (
      !forceRefresh &&
      input.checkProviderOnSettingsChange?.(previousSettings, nextSettings) === false
    ) {
      const state = yield* Ref.get(snapshotStateRef);
      const nextGeneration = enrichmentRunning
        ? state.enrichmentGeneration + (settingsChanged ? 1 : 0)
        : state.enrichmentGeneration + 1;
      yield* Ref.set(snapshotStateRef, {
        ...state,
        enrichmentGeneration: nextGeneration,
      });
      yield* Ref.set(settingsRef, nextSettings);
      yield* restartSnapshotEnrichment(nextSettings, state.snapshot, nextGeneration, {
        forceRestart: settingsChanged,
        bypassCooldown: settingsChanged,
      });
      return state.snapshot;
    }

    // A probe without usage must not erase a report published while its I/O was in flight.
    const usageBeforeProbe = (yield* Ref.get(snapshotStateRef)).snapshot.usageLimits;
    const probedSnapshot = yield* input.checkProvider.pipe(
      Effect.provideService(DeferringFailedCheck, options?.deferFailure === true),
    );
    // One failed periodic check over a ready provider is often transient; recheck before showing it.
    if (
      options?.deferFailure === true &&
      probedSnapshot.status === "error" &&
      probedSnapshot.auth.status !== "unauthenticated"
    ) {
      const { snapshot } = yield* Ref.get(snapshotStateRef);
      if (snapshot.enabled && snapshot.status === "ready") {
        yield* Ref.set(recheckPendingRef, true);
        return snapshot;
      }
    }
    const enrichedAt = yield* Ref.get(lastSuccessfulEnrichmentAtRef);
    const retainCatalog =
      !settingsChanged &&
      (enrichmentRunning ||
        (enrichedAt !== null &&
          (yield* Clock.currentTimeMillis) - enrichedAt <
            Duration.toMillis(SNAPSHOT_ENRICHMENT_COOLDOWN)));
    const { snapshot: nextSnapshot, generation: nextGeneration } = yield* Ref.modify(
      snapshotStateRef,
      (state) => {
        const generation =
          input.enrichSnapshot && (!enrichmentRunning || settingsChanged)
            ? state.enrichmentGeneration + 1
            : state.enrichmentGeneration;
        // Failed reads retain limits only for the same account and original workspace.
        const previous = state.snapshot.auth;
        const differs = (a: string | undefined, b: string | undefined) =>
          a !== undefined && b !== undefined && a !== b;
        const switchedAccount =
          differs(probedSnapshot.auth.email?.toLowerCase(), previous.email?.toLowerCase()) ||
          (probedSnapshot.auth.workspaceId !== undefined &&
            probedSnapshot.auth.workspaceId !== previous.workspaceId);
        const authCleared = probedSnapshot.auth.status === "unauthenticated";
        const usageLimits =
          switchedAccount || authCleared
            ? probedSnapshot.usageLimits
            : probedSnapshot.usageLimits === undefined &&
                state.snapshot.usageLimits !== usageBeforeProbe
              ? state.snapshot.usageLimits
              : resolveUsageLimitsAfterProbe({
                  published: state.snapshot.usageLimits,
                  probed: probedSnapshot.usageLimits,
                });
        const workspaceId =
          usageLimits === probedSnapshot.usageLimits ? undefined : state.snapshot.auth.workspaceId;
        const usageAuthLabel =
          !switchedAccount &&
          !authCleared &&
          usageLimits?.checkedAt === state.snapshot.usageLimits?.checkedAt
            ? state.usageAuthLabel
            : undefined;
        const labeledProbe =
          usageAuthLabel === undefined
            ? probedSnapshot
            : {
                ...probedSnapshot,
                auth: { ...probedSnapshot.auth, label: usageAuthLabel ?? undefined },
              };
        const base = withUsageLimits(
          workspaceId && !probedSnapshot.auth.workspaceId
            ? { ...labeledProbe, auth: { ...labeledProbe.auth, workspaceId } }
            : labeledProbe,
          usageLimits,
        );
        // A basic probe may only know the built-in catalog. Preserve discovery
        // results while its replacement is running or deliberately throttled.
        const enrichedCatalog =
          retainCatalog &&
          base.enabled &&
          base.installed &&
          !authCleared &&
          base.version === state.snapshot.version &&
          !authIdentityChanged(state.snapshot.auth, base.auth)
            ? state.enrichedCatalog
            : {};
        const snapshot = { ...base, ...enrichedCatalog };
        return [
          { snapshot, generation },
          {
            snapshot,
            enrichedCatalog,
            enrichmentGeneration: generation,
            usageAuthLabel,
            checked: true,
          },
        ] as const;
      },
    );
    const enrichmentMustRestart =
      settingsChanged ||
      currentSnapshot.enabled !== nextSnapshot.enabled ||
      currentSnapshot.installed !== nextSnapshot.installed ||
      currentSnapshot.version !== nextSnapshot.version ||
      authIdentityChanged(currentSnapshot.auth, nextSnapshot.auth);
    const generation =
      !settingsChanged && enrichmentMustRestart && enrichmentRunning
        ? nextGeneration + 1
        : nextGeneration;
    if (generation !== nextGeneration) {
      yield* Ref.update(snapshotStateRef, (state) => ({
        ...state,
        enrichmentGeneration: generation,
      }));
    }
    yield* Ref.set(settingsRef, nextSettings);
    yield* PubSub.publish(changesPubSub, nextSnapshot);
    yield* restartSnapshotEnrichment(nextSettings, nextSnapshot, generation, {
      forceRestart: enrichmentMustRestart,
      bypassCooldown: enrichmentMustRestart,
    });
    return nextSnapshot;
  });
  const applySnapshot = (
    nextSettings: Settings,
    options?: { readonly forceRefresh?: boolean; readonly detectSettingsChange?: boolean },
  ) => refreshSemaphore.withPermits(1)(applySnapshotBase(nextSettings, options));

  // Providers call this on every token-usage tick, usually without changing the snapshot.
  const applyUsageLimits: ManagedServerProvider["applyUsageLimits"] = Effect.fnUntraced(
    function* (update) {
      const snapshotToPublish = yield* Ref.modify(snapshotStateRef, (state) => {
        const complete = update.complete && update.windows.length > 0;
        const usageLimits = complete
          ? makeUsageLimits(update)
          : applyUsageLimitsUpdate({
              previous: state.snapshot.usageLimits,
              update,
              checkedAt: update.checkedAt,
              ...(update.verified ? { verified: true } : {}),
            });
        const { auth } = state.snapshot;
        const label = update.windows.length > 0 ? update.authLabel : undefined;
        const relabel =
          (label !== undefined || (complete && state.usageAuthLabel !== undefined)) &&
          label !== auth.label;
        if (usageLimits === state.snapshot.usageLimits && !relabel) {
          return [null, state] as const;
        }
        const snapshot = withUsageLimits(
          relabel ? { ...state.snapshot, auth: { ...auth, label } } : state.snapshot,
          usageLimits,
        );
        return [
          snapshot,
          {
            ...state,
            snapshot,
            usageAuthLabel: label ?? (complete ? null : state.usageAuthLabel),
          },
        ] as const;
      });
      if (snapshotToPublish !== null) {
        yield* PubSub.publish(changesPubSub, snapshotToPublish);
      }
    },
  );

  const refreshSnapshot = Effect.fn("refreshSnapshot")(function* () {
    const nextSettings = yield* input.getSettings;
    return yield* applySnapshot(nextSettings, { forceRefresh: true, detectSettingsChange: true });
  });

  const refreshUsage = Effect.fn("ManagedServerProvider.refreshUsage")(function* () {
    const { snapshot } = yield* Ref.get(snapshotStateRef);
    const canProbeUsage =
      input.checkUsageLimits !== undefined &&
      snapshot.enabled &&
      snapshot.installed &&
      snapshot.auth.status !== "unauthenticated";
    if (canProbeUsage) {
      const claim = Symbol();
      const release = Ref.update(usageRefreshQueued, (queued) =>
        queued === claim ? null : queued,
      );
      yield* Effect.uninterruptibleMask((restore) =>
        Ref.modify(usageRefreshQueued, (queued) => [queued !== null, queued ?? claim]).pipe(
          Effect.flatMap((held) =>
            held
              ? Effect.void
              : restore(
                  refreshSemaphore.withPermits(1)(
                    release.pipe(
                      Effect.andThen(input.invalidateUsageCache ?? Effect.void),
                      Effect.andThen(input.checkUsageLimits!),
                      Effect.flatMap((probed) =>
                        Ref.modify(snapshotStateRef, (state) => {
                          const usageLimits = resolveUsageLimitsAfterProbe({
                            published: state.snapshot.usageLimits,
                            probed,
                          });
                          const next = withUsageLimits(state.snapshot, usageLimits);
                          return [next, { ...state, snapshot: next }] as const;
                        }),
                      ),
                      Effect.tap((next) => PubSub.publish(changesPubSub, next)),
                    ),
                  ),
                ),
          ),
        ),
      );
      return;
    }
    if (
      !snapshot.enabled ||
      !snapshot.usageLimits ||
      snapshot.usageLimits.unavailable?.reason === "unsupported"
    )
      return;
    // An in-flight refresh may have read cached usage, so one refresh waits behind it.
    const claim = Symbol();
    const release = Ref.update(usageRefreshQueued, (queued) => (queued === claim ? null : queued));
    yield* Effect.uninterruptibleMask((restore) =>
      Ref.modify(usageRefreshQueued, (queued) => [queued !== null, queued ?? claim]).pipe(
        Effect.flatMap((held) =>
          held
            ? Effect.void
            : restore(
                refreshSemaphore.withPermits(1)(
                  release.pipe(
                    Effect.andThen(input.invalidateUsageCache ?? Effect.void),
                    Effect.andThen(input.getSettings),
                    Effect.flatMap((settings) =>
                      applySnapshotBase(settings, {
                        forceRefresh: true,
                        detectSettingsChange: true,
                      }),
                    ),
                  ),
                ),
              ).pipe(Effect.onInterrupt(() => release)),
        ),
      ),
    );
  });

  const needsUsageRecovery = (snapshot: ServerProvider) =>
    input.checkUsageLimits !== undefined &&
    snapshot.installed &&
    snapshot.status === "ready" &&
    snapshot.auth.status === "authenticated" &&
    snapshot.usageLimits?.unavailable?.reason === "probeFailed";

  const needsProviderRefresh = (snapshot: ServerProvider) =>
    input.refreshOnInterval !== false &&
    (typeof input.refreshOnInterval !== "function" || input.refreshOnInterval(snapshot));

  const refreshOnInterval = Effect.fn("ManagedServerProvider.refreshOnInterval")(function* (
    deferFailure: boolean,
  ) {
    const { snapshot } = yield* Ref.get(snapshotStateRef);
    if (!snapshot.enabled) return;
    if (!needsUsageRecovery(snapshot) || !input.checkUsageLimits) {
      if (needsProviderRefresh(snapshot)) {
        yield* applySnapshotBase(yield* input.getSettings, { forceRefresh: true, deferFailure });
      }
      return;
    }
    const probed = yield* input.checkUsageLimits;
    const next = yield* Ref.modify(snapshotStateRef, (state) => {
      const usageLimits = resolveUsageLimitsAfterProbe({
        published: state.snapshot.usageLimits,
        probed,
      });
      const snapshot = withUsageLimits(state.snapshot, usageLimits);
      return [snapshot, { ...state, snapshot }] as const;
    });
    yield* PubSub.publish(changesPubSub, next);
  });

  const shouldRefreshOnInterval = Effect.gen(function* () {
    const state = yield* Ref.get(snapshotStateRef);
    // A disabled instance has nothing to probe; a periodic check would only
    // republish a snapshot that differs in checkedAt.
    if (
      !state.snapshot.enabled ||
      (!needsUsageRecovery(state.snapshot) && !needsProviderRefresh(state.snapshot))
    ) {
      return false;
    }
    const instanceId = state.snapshot.instanceId;
    const [genericDemand, instanceDemand] = yield* Effect.all([
      host.shouldRunBackgroundWork({ type: "provider-status" }),
      host.shouldRunBackgroundWork({ type: "provider-status", instanceId }),
    ]);
    return genericDemand || instanceDemand;
  });

  const getRefreshInterval =
    input.refreshInterval !== undefined
      ? Effect.succeed(input.refreshInterval)
      : host.settings.get.pipe(
          Effect.map(
            (settings) =>
              resolveServerBackgroundActivitySettings(settings).providerHealthRefreshInterval,
          ),
          Effect.orElseSucceed(() => DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL),
        );

  const refreshIntervalChanges = yield* Queue.sliding<void>(1);
  if (input.refreshInterval === undefined) {
    const serverSettingsChanges = yield* host.settings.subscribe;
    yield* serverSettingsChanges.pipe(
      Stream.map((settings) =>
        Duration.toMillis(
          resolveServerBackgroundActivitySettings(settings).providerHealthRefreshInterval,
        ),
      ),
      Stream.changes,
      Stream.runForEach(() => Queue.offer(refreshIntervalChanges, undefined).pipe(Effect.asVoid)),
      Effect.forkScoped,
    );
  }

  // A failed check must not end this subscription: the next settings change
  // retries, like the periodic and initial checks below.
  yield* Stream.runForEach(input.streamSettings, (nextSettings) =>
    Effect.asVoid(applySnapshot(nextSettings)).pipe(Effect.ignoreCause({ log: true })),
  ).pipe(Effect.forkScoped);

  yield* Effect.forever(
    Effect.all([getRefreshInterval, Ref.getAndSet(recheckPendingRef, false)]).pipe(
      Effect.flatMap(([configuredInterval, recheckPending]) => {
        const refreshInterval = recheckPending ? FAILED_CHECK_RECHECK_DELAY : configuredInterval;
        // @effect-diagnostics-next-line raceFirstWithSleepToTimeout:off - races the interval against a settings-change signal, not a timeout
        return Effect.raceFirst(
          Effect.sleep(
            Duration.toMillis(Duration.fromInputUnsafe(refreshInterval)) <= 0
              ? "60 seconds"
              : refreshInterval,
          ).pipe(Effect.as(true)),
          Queue.take(refreshIntervalChanges).pipe(Effect.as(false)),
        ).pipe(
          Effect.flatMap((intervalElapsed) =>
            intervalElapsed && Duration.toMillis(Duration.fromInputUnsafe(refreshInterval)) > 0
              ? shouldRefreshOnInterval.pipe(
                  Effect.flatMap((shouldRefresh) =>
                    shouldRefresh
                      ? refreshSemaphore.withPermits(1)(refreshOnInterval(!recheckPending))
                      : Effect.void,
                  ),
                )
              : Effect.void,
          ),
        );
      }),
      Effect.ignoreCause({ log: true }),
    ),
  ).pipe(Effect.forkScoped);

  // Probes spawn provider CLIs; starting them during server startup slows the first client load.
  yield* (host.awaitServerReady ?? Effect.void).pipe(
    Effect.andThen(
      // Read under the lock, so a settings check in flight cannot be overwritten with older settings.
      refreshSemaphore.withPermits(1)(
        Ref.get(settingsRef).pipe(
          Effect.flatMap((settings) => applySnapshotBase(settings, { forceRefresh: true })),
        ),
      ),
    ),
    Effect.ignoreCause({ log: true }),
    Effect.forkScoped,
  );

  return {
    resolveMaintenance: input.resolveMaintenance,
    getSnapshot: Ref.get(snapshotStateRef).pipe(Effect.map((state) => state.snapshot)),
    isAwaitingFirstCheck: Ref.get(snapshotStateRef).pipe(Effect.map((state) => !state.checked)),
    refresh: input
      .resolveMaintenance({ fresh: true })
      .pipe(Effect.andThen(refreshSnapshot), Effect.tapError(Effect.logError), Effect.orDie),
    applyUsageLimits,
    refreshUsage: refreshUsage(),
    get streamChanges() {
      return Stream.fromPubSub(changesPubSub);
    },
  } satisfies ManagedServerProvider;
});
