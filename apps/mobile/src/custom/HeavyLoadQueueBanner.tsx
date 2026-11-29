import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useThreadShell } from "../state/entities";
import { usePreparedConnection } from "../state/session";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";
import {
  EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  cancelMobileHeavyLoadQueueEntry,
  fetchMobileHeavyLoadQueueStatus,
  findMobileQueuedEntryForThread,
  formatMobileQueueElapsed,
  prioritizeMobileHeavyLoadQueueEntry,
  shouldPollMobileHeavyLoadQueue,
  type MobileHeavyLoadQueueSnapshot,
} from "./heavyLoadQueue";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile heavy-load concurrency banner renders concise Chinese UI copy */

const POLL_INTERVAL_MS = 1_500;

export interface HeavyLoadQueueBannerProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly threadStatus?: string | null | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly enabled?: boolean | undefined;
}

export function HeavyLoadQueueBanner(props: HeavyLoadQueueBannerProps) {
  const isFocused = useIsFocused();
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const isDark = (props.appearance ?? systemScheme) === "dark";
  const shell = useThreadShell({
    environmentId: props.environmentId,
    threadId: ThreadId.make(props.threadId),
  });
  const threadStatus =
    props.threadStatus ?? shell?.runtime?.status ?? shell?.latestRun?.status ?? null;
  const preparedOption = usePreparedConnection(props.environmentId);
  const connection = resolveCustomServerConnectionFromPrepared(Option.getOrNull(preparedOption));
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [snapshot, setSnapshot] = useState<MobileHeavyLoadQueueSnapshot>(
    EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingAction, setPendingAction] = useState<"prioritize" | "cancel" | null>(null);

  const hasQueuedEntries = snapshot.queued.length > 0;
  const shouldPoll = shouldPollMobileHeavyLoadQueue({
    threadStatus,
    hasQueuedEntries,
    appActive,
    isFocused,
    enabled: props.enabled,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState so queue polling pauses when app moves to background
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the server heavy-load queue endpoint only while active thread is starting/pending or queue is non-empty
  useEffect(() => {
    if (!shouldPoll || connection === null) {
      return;
    }
    let disposed = false;
    let activeController: AbortController | null = null;

    const loadStatus = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      void fetchMobileHeavyLoadQueueStatus({
        connection,
        signal: controller.signal,
      }).then((result) => {
        if (disposed || controller.signal.aborted) return;
        if (result.ok) {
          setNowMs(Date.now());
          setSnapshot(result.snapshot);
        }
      });
    };

    loadStatus();
    const timer = setInterval(loadStatus, POLL_INTERVAL_MS);
    return () => {
      disposed = true;
      clearInterval(timer);
      activeController?.abort();
    };
  }, [connection, shouldPoll]);

  const queuedEntry = snapshot.enabled
    ? findMobileQueuedEntryForThread(snapshot, props.threadId)
    : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks elapsed wait time once per second only while this thread is queued
  useEffect(() => {
    if (!snapshot.enabled || queuedEntry === null) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [queuedEntry, snapshot.enabled]);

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
