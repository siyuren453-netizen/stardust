import { useIsFocused, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { isAppActive, subscribeAppState, useAppActive } from "../lib/appState";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useEnvironmentScopeDenied, usePreparedConnection } from "../state/session";
import {
  buildProgressStore,
  formatBuildProgressEta,
  formatBuildProgressPlatform,
  shouldPollBuildProgress,
  type BuildProgressItem,
} from "./buildProgress";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";

/* oxlint-disable t3code/no-untranslated-copy -- Glimmer's custom build progress uses Chinese copy. */

type BuildProgressBannerProps = {
  readonly environmentId: EnvironmentId | null;
  readonly appearance: MobileThemeAppearance;
  readonly visible?: boolean;
} & (
  | { readonly variant: "card" }
  | { readonly variant: "strip"; readonly top?: number; readonly stacked?: boolean }
);

function buildPercent(item: BuildProgressItem) {
  return Math.round(Math.max(0, Math.min(100, item.job.percent)));
}

function buildName({ job }: BuildProgressItem) {
  return [job.label?.trim() || job.project, formatBuildProgressPlatform(job.platform), job.version]
    .filter(Boolean)
    .join(" · ");
}

function BuildProgressRow({
  item,
  tokens,
  onDismiss,
}: {
  readonly item: BuildProgressItem;
  readonly tokens: GlimmerDepthTokens;
  readonly onDismiss?: (() => Promise<boolean>) | undefined;
}) {
  const [dismissState, setDismissState] = useState<"idle" | "pending" | "failed">("idle");
  const { job, eta } = item;
  const running = job.status === "running";
  const succeeded = job.status === "succeeded";
  const color = running ? tokens.accent : succeeded ? tokens.ok : tokens.bad;
  const percent = buildPercent(item);
  const status = running ? formatBuildProgressEta(eta) : succeeded ? "已完成" : "打包失败";
  const summary = dismissState === "failed" ? "关闭失败，请重试" : job.error || job.stage;

  const dismiss = async () => {
    if (!onDismiss || dismissState === "pending") return;
    setDismissState("pending");
    setDismissState((await onDismiss()) ? "idle" : "failed");
  };

  return (
    <View style={styles.row}>
      <View style={styles.rowLine}>
        <AppText numberOfLines={1} style={[styles.name, styles.jobName, { color: tokens.t1 }]}>
          {buildName(item)}
        </AppText>
        <AppText style={[styles.detail, GLIMMER_TABULAR_NUM_STYLE, { color }]}>
          {running ? `${percent}% · ${status}` : status}
        </AppText>
        {onDismiss && !running ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`关闭 ${buildName(item)} 的打包结果`}
            disabled={dismissState === "pending"}
            hitSlop={8}
            onPress={() => void dismiss()}
            style={styles.dismiss}
          >
            <SymbolView name="xmark" size={12} tintColor={tokens.t2} type="monochrome" />
          </Pressable>
        ) : null}
      </View>
      {summary ? (
        <AppText
          numberOfLines={1}
          style={[styles.detail, { color: dismissState === "failed" ? tokens.bad : tokens.t2 }]}
        >
          {summary}
        </AppText>
      ) : null}
      {running ? (
        <View style={[styles.track, { backgroundColor: tokens.statusAccentBg }]}>
          <View style={{ width: `${percent}%`, height: "100%", backgroundColor: color }} />
        </View>
      ) : null}
    </View>
  );
}

function BuildProgressStrip({
  items,
  top,
  stacked,
  tokens,
}: {
  readonly items: readonly [BuildProgressItem, ...BuildProgressItem[]];
  readonly top?: number | undefined;
  readonly stacked?: boolean | undefined;
  readonly tokens: GlimmerDepthTokens;
}) {
  const [expanded, setExpanded] = useState(false);
  const [first] = items;
  const platform = formatBuildProgressPlatform(first.job.platform);

  return (
    <View
      style={[
        stacked ? styles.stripStacked : styles.strip,
        stacked ? null : { top: top ?? 0 },
        { backgroundColor: tokens.sheet, borderColor: tokens.line },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        hitSlop={8}
        onPress={() => setExpanded(!expanded)}
        style={styles.stripButton}
      >
        <AppText numberOfLines={1} style={[styles.stripTitle, { color: tokens.t1 }]}>
          {items.length === 1 ? `${platform} 打包` : `${platform} 打包 · 另 ${items.length - 1} 项`}
        </AppText>
        <AppText style={[styles.detail, GLIMMER_TABULAR_NUM_STYLE, { color: tokens.accent }]}>
          {`${buildPercent(first)}% · ${formatBuildProgressEta(first.eta)}`}
        </AppText>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={10}
          tintColor={tokens.t2}
          type="monochrome"
        />
      </Pressable>
      {expanded ? (
        <ScrollView nestedScrollEnabled style={[styles.stripDetails, { borderColor: tokens.line }]}>
          {items.map((item) => (
            <BuildProgressRow key={item.job.jobId} item={item} tokens={tokens} />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

export function BuildProgressBanner(props: BuildProgressBannerProps) {
  const { environmentId } = props;
  const appActive = useAppActive();
  const focused = useIsFocused();
  const navigation = useNavigation();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const operateDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const visible = props.visible !== false && !readDenied;
  const enabled = shouldPollBuildProgress({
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
          unsubscribe = buildProgressStore.subscribe(environmentId, { connection, onChange });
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
  const items = useSyncExternalStore(subscribe, () =>
    buildProgressStore.getSnapshot(enabled ? environmentId : null),
  );

  if (items.length === 0 || environmentId === null) return null;
  const tokens = getGlimmerDepthTokens(props.appearance);
  if (props.variant === "strip") {
    const [first, ...rest] = items.filter(({ job }) => job.status === "running");
    return first ? (
      <BuildProgressStrip
        key={environmentId}
        items={[first, ...rest]}
        top={props.top}
        stacked={props.stacked}
        tokens={tokens}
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
      <AppText accessibilityRole="header" style={[styles.name, { color: tokens.t1 }]}>
        打包进度
      </AppText>
      {items.map((item) => (
        <BuildProgressRow
          key={`${environmentId}:${item.job.jobId}`}
          item={item}
          tokens={tokens}
          onDismiss={
            operateDenied
              ? undefined
              : () => buildProgressStore.dismiss(environmentId, item.job.jobId)
          }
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
  strip: {
    position: "absolute",
    alignSelf: "center",
    maxWidth: "92%",
    zIndex: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  stripStacked: {
    alignSelf: "stretch",
    width: "100%",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  stripButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  stripTitle: { flexShrink: 1, fontSize: 12, fontWeight: "600" },
  stripDetails: { maxHeight: 200, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10 },
  row: { gap: 4, paddingVertical: 6 },
  rowLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { fontSize: 13, fontWeight: "600" },
  jobName: { flex: 1 },
  detail: { fontSize: 12 },
  dismiss: { width: 24, minHeight: 24, alignItems: "center", justifyContent: "center" },
  track: { height: 3, borderRadius: 2, overflow: "hidden" },
});
