import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { useAppActive } from "../lib/appState";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useThreadShell } from "../state/entities";
import { usePreparedConnection } from "../state/session";
import { subscribeCustomEvents, type SubscribeCustomEvents } from "./customEventsClient";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "./customHttp";
import {
  EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  MOBILE_HEAVY_LOAD_QUEUE_FALLBACK_ACTIVE_POLL_MS,
  cancelMobileHeavyLoadQueueEntry,
  fetchMobileHeavyLoadQueueStatus,
  findMobileQueuedEntryForThread,
  formatMobileQueueElapsed,
  isHeavyLoadQueueAuthStatus,
  parseMobileHeavyLoadQueueSnapshot,
  prioritizeMobileHeavyLoadQueueEntry,
  shouldPollMobileHeavyLoadQueue,
  type FetchMobileHeavyLoadQueueResult,
  type MobileHeavyLoadQueueSnapshot,
} from "./heavyLoadQueue";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile heavy-load concurrency banner renders concise Chinese UI copy */

export const HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS = MOBILE_HEAVY_LOAD_QUEUE_FALLBACK_ACTIVE_POLL_MS;
export const HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS = 1_000;

export function isHeavyLoadQueueBannerActive(input: {
  readonly active?: boolean | undefined;
  readonly isFocused: boolean;
  readonly appActive: boolean;
}): boolean {
  return input.active !== false && input.isFocused && input.appActive;
}

export function shouldPollHeavyLoadQueueBanner(input: {
  readonly threadStatus?: string | null | undefined;
  readonly hasQueuedEntries: boolean;
  readonly active?: boolean | undefined;
  readonly isFocused: boolean;
  readonly appActive: boolean;
  readonly enabled?: boolean | undefined;
}): boolean {
  if (input.active === false) {
    return false;
  }
  return shouldPollMobileHeavyLoadQueue({
    threadStatus: input.threadStatus,
    hasQueuedEntries: input.hasQueuedEntries,
    appActive: input.appActive,
    isFocused: input.isFocused,
    enabled: input.enabled,
  });
}

export function shouldTickHeavyLoadQueueClock(input: {
  readonly queueEnabled: boolean;
  readonly hasQueuedEntry: boolean;
  readonly active?: boolean | undefined;
  readonly isFocused: boolean;
  readonly appActive: boolean;
  readonly enabled?: boolean | undefined;
}): boolean {
  if (input.enabled === false || !input.queueEnabled || !input.hasQueuedEntry) {
    return false;
  }
  return isHeavyLoadQueueBannerActive({
    active: input.active,
    isFocused: input.isFocused,
    appActive: input.appActive,
  });
}

export interface HeavyLoadQueuePollerDeps {
  readonly fetchStatus: (input: {
    readonly connection: CustomServerConnection;
    readonly signal: AbortSignal;
  }) => Promise<FetchMobileHeavyLoadQueueResult>;
  readonly onSnapshot: (payload: {
    readonly snapshot: MobileHeavyLoadQueueSnapshot;
    readonly nowMs: number;
  }) => void;
  readonly onAuthExpired?: ((status: number) => void) | undefined;
  readonly intervalMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export interface HeavyLoadQueuePoller {
  readonly start: (connection: CustomServerConnection) => void;
  readonly stop: () => void;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
}

export function createHeavyLoadQueuePoller(deps: HeavyLoadQueuePollerDeps): HeavyLoadQueuePoller {
  const intervalMs = deps.intervalMs ?? HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS;
  const now = deps.now ?? Date.now;
  let disposed = false;
  let running = false;
  let requestSeq = 0;
  let activeConnection: CustomServerConnection | null = null;
  let activeController: AbortController | null = null;
  let timerId: ReturnType<typeof setInterval> | null = null;

  const clearTimer = () => {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const abortInFlight = () => {
    requestSeq += 1;
    activeController?.abort();
    activeController = null;
  };

  const stop = () => {
    running = false;
    activeConnection = null;
    clearTimer();
    abortInFlight();
  };

  const loadStatus = () => {
    if (disposed || !running || activeConnection === null || activeController !== null) {
      return;
    }
    const seq = requestSeq + 1;
    requestSeq = seq;
    const controller = new AbortController();
    activeController = controller;
    void deps
      .fetchStatus({
        connection: activeConnection,
        signal: controller.signal,
      })
      .then(
        (result) => {
          if (disposed || !running || seq !== requestSeq || controller.signal.aborted) {
            return;
          }
          if (activeController === controller) {
            activeController = null;
          }
          if (result.ok) {
            deps.onSnapshot({ snapshot: result.snapshot, nowMs: now() });
          } else if (isHeavyLoadQueueAuthStatus(result.status)) {
            stop();
            deps.onAuthExpired?.(result.status ?? 401);
          }
        },
        () => {
          if (activeController === controller) {
            activeController = null;
          }
        },
      );
  };

  return {
    start: (connection) => {
      if (disposed) {
        return;
      }
      clearTimer();
      abortInFlight();
      activeConnection = connection;
      running = true;
      loadStatus();
      timerId = setInterval(loadStatus, intervalMs);
    },
    stop,
    dispose: () => {
      disposed = true;
      stop();
    },
    isRunning: () => running && timerId !== null,
  };
}

export interface HeavyLoadQueueClockControllerDeps {
  readonly onTick: (nowMs: number) => void;
  readonly intervalMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export interface HeavyLoadQueueClockController {
  readonly start: () => void;
  readonly stop: () => void;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
}

export function createHeavyLoadQueueClockController(
  deps: HeavyLoadQueueClockControllerDeps,
): HeavyLoadQueueClockController {
  const intervalMs = deps.intervalMs ?? HEAVY_LOAD_QUEUE_CLOCK_INTERVAL_MS;
  const now = deps.now ?? Date.now;
  let disposed = false;
  let running = false;
  let timerId: ReturnType<typeof setInterval> | null = null;

  const clearTimer = () => {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const stop = () => {
    running = false;
    clearTimer();
  };

  return {
    start: () => {
      if (disposed) {
        return;
      }
      clearTimer();
      running = true;
      deps.onTick(now());
      timerId = setInterval(() => {
        if (disposed || !running) {
          clearTimer();
          return;
        }
        deps.onTick(now());
      }, intervalMs);
    },
    stop,
    dispose: () => {
      disposed = true;
      stop();
    },
    isRunning: () => running && timerId !== null,
  };
}

export function subscribeHeavyLoadQueueBannerEvents(
  connection: CustomServerConnection,
  onSnapshot: (snapshot: MobileHeavyLoadQueueSnapshot) => void,
  deps?: {
    readonly subscribe?: SubscribeCustomEvents | undefined;
    readonly fetchStatus?: typeof fetchMobileHeavyLoadQueueStatus | undefined;
  },
): () => void {
  const subscribe = deps?.subscribe ?? subscribeCustomEvents;
  const fetchStatus = deps?.fetchStatus ?? fetchMobileHeavyLoadQueueStatus;
  return subscribe(connection, "load-queue", {
    receive: (payload) => {
      const next = parseMobileHeavyLoadQueueSnapshot(payload);
      if (next) {
        onSnapshot(next);
      }
    },
    poll: async (signal) => {
      const result = await fetchStatus({ connection, signal });
      if (result.ok) {
        return result.snapshot;
      }
      if (isHeavyLoadQueueAuthStatus(result.status)) {
        return { ok: false, status: result.status, error: result.error };
      }
      return null;
    },
    interval: () => HEAVY_LOAD_QUEUE_POLL_INTERVAL_MS,
  });
}

export interface HeavyLoadQueueBannerProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly threadStatus?: string | null | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly enabled?: boolean | undefined;
  readonly active?: boolean | undefined;
}

export function HeavyLoadQueueBanner(props: HeavyLoadQueueBannerProps) {
  const isFocused = useIsFocused();
  const appActive = useAppActive();
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const isDark = (props.appearance ?? systemScheme) === "dark";
  const shell = useThreadShell({
    environmentId: props.environmentId,
    threadId: ThreadId.make(props.threadId),
  });
  const threadStatus =
    props.threadStatus ?? shell?.runtime?.status ?? shell?.latestRun?.status ?? null;
  const preparedOption = usePreparedConnection(props.environmentId);
  const connection = useMemo(
    () => resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption)),
    [preparedOption],
  );
  const [snapshot, setSnapshot] = useState<MobileHeavyLoadQueueSnapshot>(
    EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingAction, setPendingAction] = useState<"prioritize" | "cancel" | null>(null);
  const clockControllerRef = useRef<HeavyLoadQueueClockController | null>(null);

  const hasQueuedEntries = snapshot.queued.length > 0;
  const shouldPoll = shouldPollHeavyLoadQueueBanner({
    threadStatus,
    hasQueuedEntries,
    active: props.active,
    isFocused,
    appActive,
    enabled: props.enabled,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes elapsed clock timer on unmount
  useEffect(() => {
    return () => {
      clockControllerRef.current?.dispose();
      clockControllerRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to shared customEventsClient load-queue SSE push (with automatic fallback polling) only while active thread is starting/pending or queue is non-empty
  useEffect(() => {
    if (!shouldPoll || connection === null) {
      return;
    }
    return subscribeHeavyLoadQueueBannerEvents(connection, (nextSnapshot) => {
      setNowMs(Date.now());
      setSnapshot(nextSnapshot);
    });
  }, [connection, shouldPoll]);

  const queuedEntry = snapshot.enabled
    ? findMobileQueuedEntryForThread(snapshot, props.threadId)
    : null;
  const shouldTickClock = shouldTickHeavyLoadQueueClock({
    queueEnabled: snapshot.enabled,
    hasQueuedEntry: queuedEntry !== null,
    active: props.active,
    isFocused,
    appActive,
    enabled: props.enabled,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs elapsed wait time immediately on resume and ticks once per second only while active and queued
  useEffect(() => {
    if (!shouldTickClock) {
      clockControllerRef.current?.stop();
      return;
    }
    if (clockControllerRef.current === null) {
      clockControllerRef.current = createHeavyLoadQueueClockController({
        onTick: setNowMs,
      });
    }
    const clockController = clockControllerRef.current;
    clockController.start();
    return () => {
      clockController.stop();
    };
  }, [shouldTickClock]);

  if (!snapshot.enabled || queuedEntry === null) {
    return null;
  }

  const activeCount = Math.max(queuedEntry.activeCountAhead, snapshot.active.length);
  const elapsedLabel = formatMobileQueueElapsed(queuedEntry.enqueuedAtMs, nowMs);

  const handlePrioritize = async () => {
    if (pendingAction !== null || connection === null) return;
    setPendingAction("prioritize");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const result = await prioritizeMobileHeavyLoadQueueEntry({
      connection,
      queueId: queuedEntry.queueId,
      threadId: queuedEntry.threadId,
    });
    if (result.ok) {
      setSnapshot(result.snapshot);
    }
    setPendingAction(null);
  };

  const handleCancel = async () => {
    if (pendingAction !== null || connection === null) return;
    setPendingAction("cancel");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const result = await cancelMobileHeavyLoadQueueEntry({
      connection,
      queueId: queuedEntry.queueId,
      threadId: queuedEntry.threadId,
    });
    if (result.ok) {
      setSnapshot(result.snapshot);
    }
    setPendingAction(null);
  };

  const containerBg = isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(245, 158, 11, 0.12)";
  const containerBorder = isDark ? "rgba(251, 191, 36, 0.34)" : "rgba(217, 119, 6, 0.28)";
  const accentColor = isDark ? "#FCD34D" : "#B45309";
  const prioritizeBg = isDark ? "rgba(251, 191, 36, 0.24)" : "rgba(217, 119, 6, 0.16)";

  return (
    <View
      accessibilityRole="summary"
      style={[
        styles.container,
        {
          backgroundColor: containerBg,
          borderColor: containerBorder,
        },
      ]}
    >
      <View style={styles.infoRow}>
        <SymbolView name="clock" size={14} tintColor={accentColor} />
        <View style={styles.textColumn}>
          <AppText
            textRole="caption"
            numberOfLines={1}
            className="font-t3-medium"
            style={{ color: accentColor }}
          >
            高负载排队中 · 第 {queuedEntry.position} 位
          </AppText>
          <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
            前有 {activeCount} 个重任务运行中 · 已等待 {elapsedLabel}
          </AppText>
        </View>
      </View>

      <View style={styles.actionsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="插队立即执行"
          disabled={pendingAction !== null}
          onPress={() => void handlePrioritize()}
          style={[styles.actionPill, { backgroundColor: prioritizeBg }]}
          className="active:opacity-70"
        >
          <AppText textRole="micro" className="font-t3-semibold" style={{ color: accentColor }}>
            插队
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="取消排队"
          disabled={pendingAction !== null}
          onPress={() => void handleCancel()}
          style={styles.cancelPill}
          className="active:opacity-70"
        >
          <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
            取消
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginHorizontal: 12,
    marginBottom: 8,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  actionPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  cancelPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
});
