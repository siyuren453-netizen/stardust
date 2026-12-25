import { LegendList } from "@legendapp/list/react-native";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";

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
  buildProgressItemsForThread,
  formatBuildProgressEta,
  formatBuildProgressPlatform,
  shouldPollBuildProgress,
  type BuildProgressItem,
} from "./buildProgress";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";

/* oxlint-disable t3code/no-untranslated-copy -- Glimmer's custom build progress uses Chinese copy. */

type BuildProgressBannerProps = {
  readonly environmentId: EnvironmentId | null;
  /** A thread detail should only show build work started by that thread. */
  readonly threadId?: string | null | undefined;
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
  environmentId,
  onPushTransfer,
}: {
  readonly item: BuildProgressItem;
  readonly tokens: GlimmerDepthTokens;
  readonly onDismiss?: (() => Promise<boolean>) | undefined;
  readonly environmentId: EnvironmentId;
  readonly onPushTransfer?: (() => Promise<boolean>) | undefined;
}) {
  const [dismissState, setDismissState] = useState<"idle" | "pending" | "failed">("idle");
  const navigation = useNavigation();
  const [pushState, setPushState] = useState<"idle" | "pending" | "done" | "failed">("idle");
  const { job, eta } = item;
  const running = job.status === "running";
  const succeeded = job.status === "succeeded";
  const color = running ? tokens.accentText : succeeded ? tokens.ok : tokens.bad;
  const percent = buildPercent(item);
  const status = running ? formatBuildProgressEta(eta) : succeeded ? "已完成" : "打包失败";
  const summary = dismissState === "failed" ? "关闭失败，请重试" : job.error || job.stage;

  const dismiss = async () => {
    if (!onDismiss || dismissState === "pending") return;
    setDismissState("pending");
    setDismissState((await onDismiss()) ? "idle" : "failed");
  };
  const push = async () => {
    if (!onPushTransfer || pushState === "pending" || pushState === "done") return;
    setPushState("pending");
    setPushState((await onPushTransfer()) ? "done" : "failed");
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
      {onPushTransfer && !running && pushState !== "done" ? (
        <Pressable
          accessibilityRole="button"
          style={styles.action}
          onPress={() => void push()}
          disabled={pushState === "pending"}
        >
          <AppText
            style={[
              styles.detail,
              { color: pushState === "failed" ? tokens.bad : tokens.accentText },
            ]}
          >
            {pushState === "pending"
              ? "正在送到文件互传…"
              : pushState === "failed"
                ? "送到文件互传失败，重试"
                : "送到文件互传"}
          </AppText>
        </Pressable>
      ) : pushState === "done" ? (
        <Pressable
          accessibilityRole="button"
          style={styles.action}
          onPress={() => navigation.navigate("FileTransfer", { environmentId })}
        >
          <AppText style={[styles.detail, { color: tokens.accentText }]}>打开文件互传</AppText>
        </Pressable>
      ) : null}
      {running ? (
        <View style={[styles.track, { backgroundColor: tokens.statusAccentBg }]}>
          <View style={{ width: `${percent}%`, height: "100%", backgroundColor: tokens.accent }} />
        </View>
      ) : null}
    </View>
  );
}

function BuildProgressList({
  environmentId,
  operateDenied,
  globalList,
  items,
  top,
  stacked,
  tokens,
}: {
  readonly environmentId: EnvironmentId;
  readonly operateDenied: boolean;
  readonly globalList: boolean;
  readonly items: readonly [BuildProgressItem, ...BuildProgressItem[]];
  readonly top?: number | undefined;
  readonly stacked?: boolean | undefined;
  readonly tokens: GlimmerDepthTokens;
}) {
  const [expanded, setExpanded] = useState(false);
  const [first] = items;
  const running = first.job.status === "running";
  const failed = items.filter(({ job }) => job.status === "failed").length;
  const platform = formatBuildProgressPlatform(first.job.platform);

  return (
    <View
      style={[
        globalList ? styles.card : stacked ? styles.stripStacked : styles.strip,
        globalList || stacked ? null : { top: top ?? 0 },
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
          {globalList
            ? `打包记录 · ${items.length}`
            : items.length === 1
              ? `${platform} 打包`
              : `${platform} 打包 · 另 ${items.length - 1} 项`}
        </AppText>
        <AppText style={[styles.detail, GLIMMER_TABULAR_NUM_STYLE, { color: tokens.accentText }]}>
          {running
            ? `${buildPercent(first)}% · ${formatBuildProgressEta(first.eta)}`
            : failed
              ? `${failed} 项失败`
              : "已完成"}
        </AppText>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={10}
          tintColor={tokens.t2}
          type="monochrome"
        />
      </Pressable>
      {expanded ? (
        // oxlint-disable-next-line t3code/require-registered-list-scroll -- nested collapsible banner list inside an existing screen scroll surface
        <LegendList
          nestedScrollEnabled
          data={items}
          keyExtractor={(item) => `${environmentId}:${item.job.jobId}`}
          estimatedItemSize={72}
          extraData={{ environmentId, tokens, operateDenied }}
          style={[styles.stripDetails, { borderColor: tokens.line }]}
          renderItem={({ item }) => (
            <BuildProgressRow
              environmentId={environmentId}
              item={item}
              tokens={tokens}
              onDismiss={
                operateDenied || item.historical
                  ? undefined
                  : () => buildProgressStore.dismiss(environmentId, item.job.jobId)
              }
              onPushTransfer={
                operateDenied || item.job.status !== "succeeded" || !item.job.artifactPath
                  ? undefined
                  : () => buildProgressStore.pushTransfer(environmentId, item.job.jobId)
              }
            />
          )}
        />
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
  const allItems = useSyncExternalStore(subscribe, () =>
    buildProgressStore.getSnapshot(enabled ? environmentId : null),
  );
  const items = buildProgressItemsForThread(allItems, props.threadId);

  const [first, ...rest] = items;
  if (!first || environmentId === null) return null;
  return (
    <BuildProgressList
      key={JSON.stringify([environmentId, props.threadId])}
      globalList={props.variant === "card"}
      environmentId={environmentId}
      operateDenied={operateDenied}
      items={[first, ...rest]}
      top={props.variant === "strip" ? props.top : undefined}
      stacked={props.variant === "strip" && props.stacked}
      tokens={getGlimmerDepthTokens(props.appearance)}
    />
  );
}

const styles = StyleSheet.create({
  action: { minHeight: 40, justifyContent: "center" },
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
    minHeight: 36,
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
