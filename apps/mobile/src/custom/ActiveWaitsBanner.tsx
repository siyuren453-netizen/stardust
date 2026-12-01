import { useIsFocused, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { useVisibleSecondClock } from "../features/threads/use-visible-second-clock";
import { isAppActive, subscribeAppState, useAppActive } from "../lib/appState";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useEnvironmentScopeDenied, usePreparedConnection } from "../state/session";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";
import {
  filterWaitsForThread,
  formatMobileWaitElapsed,
  formatMobileWaitStatus,
  mobilePeerWaitsStore,
  shouldPollMobilePeerWaits,
  type ActivePeerWait,
} from "./peerDispatch";

/* oxlint-disable t3code/no-untranslated-copy -- Glimmer's custom active waits banner uses Chinese copy. */

type ActiveWaitsBannerProps = {
  readonly environmentId: EnvironmentId | null;
  readonly appearance: MobileThemeAppearance;
  readonly visible?: boolean;
} & (
  | { readonly variant: "card" }
  | { readonly variant: "strip"; readonly threadId: ThreadId; readonly top: number }
);

function waitRouteLabel(wait: ActivePeerWait): string {
  const source = wait.sourceTitle.trim() || wait.sourceThreadId;
  const target = wait.targetTitle.trim() || wait.targetThreadId;
  return `${source} → ${target}`;
}

function waitStatusColor(status: ActivePeerWait["status"], tokens: GlimmerDepthTokens): string {
  switch (status) {
    case "waking":
      return tokens.ok;
    case "waiting":
      return tokens.warn;
    case "dispatched":
      return tokens.accent;
  }
}

function ActiveWaitRow({
  wait,
  nowMs,
  tokens,
  showDivider,
  onUnwatch,
}: {
  readonly wait: ActivePeerWait;
  readonly nowMs: number;
  readonly tokens: GlimmerDepthTokens;
  readonly showDivider?: boolean;
  readonly onUnwatch?: (() => Promise<boolean>) | undefined;
}) {
  const [unwatchState, setUnwatchState] = useState<"idle" | "pending" | "failed">("idle");
  const statusColor = waitStatusColor(wait.status, tokens);
  const route = waitRouteLabel(wait);
  const summary = unwatchState === "failed" ? "取消失败，请重试" : wait.summary.trim();

  const handleUnwatch = async () => {
    if (!onUnwatch || unwatchState === "pending") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setUnwatchState("pending");
    setUnwatchState((await onUnwatch()) ? "idle" : "failed");
  };

  return (
    <View
      style={[
        styles.row,
        showDivider
          ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }
          : null,
      ]}
    >
      <View style={styles.rowLine}>
        <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
        <AppText numberOfLines={1} style={[styles.name, styles.routeText, { color: tokens.t1 }]}>
          {route}
        </AppText>
        {onUnwatch ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`取消 ${route} 的协作等待`}
            disabled={unwatchState === "pending"}
            hitSlop={8}
            onPress={() => void handleUnwatch()}
            style={({ pressed }) => [
              styles.brakeButton,
              {
                backgroundColor: tokens.statusErrorBg,
                opacity: unwatchState === "pending" ? 0.55 : pressed ? 0.72 : 1,
              },
            ]}
          >
            <AppText
              numberOfLines={1}
              style={[styles.brakeText, { color: tokens.statusErrorColor }]}
            >
              {unwatchState === "pending" ? "取消中…" : "取消等待"}
            </AppText>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.metaLine}>
        <AppText style={[styles.meta, { color: statusColor }]}>
          {formatMobileWaitStatus(wait.status)}
        </AppText>
        <AppText style={[styles.meta, GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}>
          {`· 跳数 ${wait.depth}/${wait.maxDepth} · 已等 ${formatMobileWaitElapsed(wait.createdAtMs, nowMs)}`}
        </AppText>
      </View>
      {summary ? (
        <AppText
          numberOfLines={2}
          style={[styles.summary, { color: unwatchState === "failed" ? tokens.bad : tokens.t2 }]}
        >
          {summary}
        </AppText>
      ) : null}
    </View>
  );
}

function ActiveWaitsStrip({
  waits,
  nowMs,
  top,
  tokens,
  onUnwatchTask,
}: {
  readonly waits: readonly [ActivePeerWait, ...ActivePeerWait[]];
  readonly nowMs: number;
  readonly top: number;
  readonly tokens: GlimmerDepthTokens;
  readonly onUnwatchTask?: ((taskId: string) => Promise<boolean>) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [quickUnwatch, setQuickUnwatch] = useState<{
    readonly taskId: string;
    readonly state: "pending" | "failed";
  } | null>(null);
  const [first] = waits;
  const route = waitRouteLabel(first);
  const statusColor = waitStatusColor(first.status, tokens);
  const quickState = quickUnwatch?.taskId === first.taskId ? quickUnwatch.state : "idle";

  const handleQuickUnwatch = async () => {
    if (!onUnwatchTask || quickState === "pending") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const targetTaskId = first.taskId;
    setQuickUnwatch({ taskId: targetTaskId, state: "pending" });
    const ok = await onUnwatchTask(targetTaskId);
    setQuickUnwatch((current) => {
      if (current?.taskId !== targetTaskId) return current;
      return ok ? null : { taskId: targetTaskId, state: "failed" };
    });
  };

  return (
    <View style={[styles.strip, { top, backgroundColor: tokens.sheet, borderColor: tokens.line }]}>
      <View style={styles.stripBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            setExpanded((current) => !current);
          }}
          style={styles.stripToggle}
        >
          <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
          <AppText numberOfLines={1} style={[styles.stripTitle, { color: tokens.t1 }]}>
            {waits.length === 1 ? route : `${route} · 另 ${waits.length - 1} 项`}
          </AppText>
          <AppText style={[styles.stripMeta, GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t2 }]}>
            {`${first.depth}/${first.maxDepth}跳 · ${formatMobileWaitElapsed(first.createdAtMs, nowMs)}`}
          </AppText>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={10}
            tintColor={tokens.t2}
            type="monochrome"
          />
        </Pressable>
        {onUnwatchTask && waits.length === 1 && !expanded ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`取消 ${route} 的协作等待`}
            disabled={quickState === "pending"}
            hitSlop={8}
            onPress={() => void handleQuickUnwatch()}
            style={({ pressed }) => [
              styles.stripBrakeButton,
              {
                backgroundColor: tokens.statusErrorBg,
                opacity: quickState === "pending" ? 0.55 : pressed ? 0.72 : 1,
              },
            ]}
          >
            <AppText
              numberOfLines={1}
              style={[styles.stripBrakeText, { color: tokens.statusErrorColor }]}
            >
              {quickState === "pending" ? "取消中…" : "取消等待"}
            </AppText>
          </Pressable>
        ) : null}
      </View>
      {!expanded && quickState === "failed" ? (
        <AppText style={[styles.stripError, { color: tokens.bad }]}>取消失败，请重试</AppText>
      ) : null}
      {expanded ? (
        <ScrollView nestedScrollEnabled style={[styles.stripDetails, { borderColor: tokens.line }]}>
          {waits.map((wait, index) => (
            <ActiveWaitRow
              key={wait.taskId}
              wait={wait}
              nowMs={nowMs}
              tokens={tokens}
              showDivider={index > 0}
              onUnwatch={onUnwatchTask ? () => onUnwatchTask(wait.taskId) : undefined}
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

export function ActiveWaitsBanner(props: ActiveWaitsBannerProps) {
  const { environmentId } = props;
  const appActive = useAppActive();
  const focused = useIsFocused();
  const navigation = useNavigation();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const operateDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const visible = props.visible !== false && !readDenied;
  const enabled = shouldPollMobilePeerWaits({
    appActive,
    focused,
    visible,
    hasConnection: prepared !== null,
  });

  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!visible || environmentId === null) return () => {};
      const connection = resolveCustomServerConnectionFromPrepared(prepared);
      if (connection === null) return () => {};

      let unsubscribe: (() => void) | undefined;
      const stop = () => {
        unsubscribe?.();
        unsubscribe = undefined;
      };
      const sync = () => {
        if (!isAppActive() || !navigation.isFocused()) {
          stop();
        } else if (unsubscribe === undefined) {
          unsubscribe = mobilePeerWaitsStore.subscribe(environmentId, { connection, onChange });
        }
      };
      const unsubscribeAppState = subscribeAppState(sync);
      const unsubscribeFocus = navigation.addListener("focus", sync);
      const unsubscribeBlur = navigation.addListener("blur", stop);
      sync();
      return () => {
        stop();
        unsubscribeFocus();
        unsubscribeBlur();
        unsubscribeAppState();
      };
    },
    [environmentId, navigation, prepared, visible],
  );

  const snapshot = useSyncExternalStore(subscribe, () =>
    mobilePeerWaitsStore.getSnapshot(enabled ? environmentId : null),
  );
  const visibleWaits =
    props.variant === "strip"
      ? filterWaitsForThread(snapshot.waits, props.threadId)
      : snapshot.waits;
  const clockNowMs = useVisibleSecondClock(enabled && visibleWaits.length > 0);

  if (visibleWaits.length === 0 || environmentId === null) return null;

  const driftMs =
    snapshot.fetchedAtMs > 0 && clockNowMs >= snapshot.fetchedAtMs
      ? clockNowMs - snapshot.fetchedAtMs
      : 0;
  const referenceNowMs = snapshot.serverNowMs > 0 ? snapshot.serverNowMs + driftMs : clockNowMs;
  const tokens = getGlimmerDepthTokens(props.appearance);
  const onUnwatchTask = operateDenied
    ? undefined
    : (taskId: string) => mobilePeerWaitsStore.unwatch(environmentId, taskId);

  if (props.variant === "strip") {
    const [first, ...rest] = visibleWaits;
    return first ? (
      <ActiveWaitsStrip
        key={`${environmentId}:${props.threadId}`}
        waits={[first, ...rest]}
        nowMs={referenceNowMs}
        top={props.top}
        tokens={tokens}
        onUnwatchTask={onUnwatchTask}
      />
    ) : null;
  }

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: tokens.activeCardBg, borderColor: tokens.activeCardSubtleBorder },
      ]}
    >
      <View style={styles.cardHeader}>
        <SymbolView
          name="arrow.left.arrow.right"
          size={12}
          tintColor={tokens.accent}
          type="monochrome"
        />
        <AppText accessibilityRole="header" style={[styles.name, { color: tokens.t1 }]}>
          协作等待
        </AppText>
        <View style={[styles.countBadge, { backgroundColor: tokens.statusAccentBg }]}>
          <AppText
            style={[
              styles.countText,
              GLIMMER_TABULAR_NUM_STYLE,
              { color: tokens.statusAccentColor },
            ]}
          >
            {String(visibleWaits.length)}
          </AppText>
        </View>
      </View>
      {visibleWaits.map((wait, index) => (
        <ActiveWaitRow
          key={`${environmentId}:${wait.taskId}`}
          wait={wait}
          nowMs={referenceNowMs}
          tokens={tokens}
          showDivider={index > 0}
          onUnwatch={onUnwatchTask ? () => onUnwatchTask(wait.taskId) : undefined}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginTop: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingBottom: 2,
  },
  countBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: {
    fontSize: 11,
    fontWeight: "600",
  },
  strip: {
    position: "absolute",
    alignSelf: "center",
    maxWidth: "94%",
    zIndex: 21,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  stripBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  stripToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  stripTitle: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "600",
  },
  stripMeta: {
    fontSize: 11,
    flexShrink: 0,
  },
  stripBrakeButton: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    flexShrink: 0,
  },
  stripBrakeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  stripError: {
    fontSize: 11,
    paddingHorizontal: 10,
    paddingBottom: 5,
  },
  stripDetails: {
    maxHeight: 220,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
  },
  row: {
    gap: 4,
    paddingVertical: 6,
  },
  rowLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  name: {
    fontSize: 13,
    fontWeight: "600",
  },
  routeText: {
    flex: 1,
  },
  metaLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexWrap: "wrap",
  },
  meta: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  summary: {
    fontSize: 12,
  },
  brakeButton: {
    minHeight: 24,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  brakeText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
});
