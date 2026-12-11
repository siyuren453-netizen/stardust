import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import { WorkspacePageBar } from "../layout/workspace/WorkspacePageBar";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import {
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { approvalTextParts } from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  isPhoneLocalEnvironmentId,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ServerConfig,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useMemo, useState, type ComponentProps } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon, resolveAgentProductName } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { IconButton } from "../../components/ui/IconButton";
import { Chip } from "../../components/ui/Chip";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerPixelFox } from "../../components/ui/GlimmerPixelFox";
import { GlimmerBrandStar, NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { isChineseLocale, useCodexQuotaPoolText } from "../../custom/codexQuotaPool";
import {
  buildQuotaPaceSummary,
  formatNaturalDuration,
  formatNaturalRelativeTime,
  formatQuotaResetPhrase,
} from "../../custom/quotaPaceModel";
import { SubscriptionQuotaTrackList } from "../../custom/ThreadQuotaBar";
import { useFileTransferActionState } from "../../custom/useFileTransferActionState";
import { buildThreadQuotaOverview } from "../../custom/threadQuota";
import { useNowMinuteMs } from "../../lib/clock";
import {
  getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE,
  type GlimmerDepthTokens,
} from "../../lib/glimmerDepthSurface";
import { buildMobileMachineContext, resolveSingleMachineLabel } from "../../lib/machineLabels";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  classifyDrawerThreadStatus,
  type OverviewViewMode,
} from "../layout/workspace/workspace-drawer-model";
import { DrawerMenuButton } from "../layout/workspace/WorkspaceDrawerContext";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { pushSettings } from "../settings/push-settings";
import {
  resolveOverviewProjectLabel,
  resolveOverviewThreadProviderVisual,
  type OverviewThreadProviderVisual,
} from "./overviewActivity";
import {
  buildOverviewUnifiedSnapshot,
  type OverviewBucketKind,
  type OverviewMainSessionItem,
} from "./overviewUnifiedModel";

export interface OverviewScreenProps {
  readonly initialViewMode?: OverviewViewMode;
  readonly onBoard?: () => void;
}

type BoardFilterKey = "all" | OverviewBucketKind;

type OverviewListItem =
  | { readonly kind: "waiting-header"; readonly key: string; readonly count: number }
  | {
      readonly kind: "waiting-item";
      readonly key: string;
      readonly item: OverviewMainSessionItem;
      readonly isLast: boolean;
    }
  | { readonly kind: "waiting-empty"; readonly key: string }
  | { readonly kind: "error-header"; readonly key: string }
  | {
      readonly kind: "error-item";
      readonly key: string;
      readonly item: OverviewMainSessionItem;
      readonly isLast: boolean;
    }
  | { readonly kind: "running-header"; readonly key: string; readonly count: number }
  | {
      readonly kind: "running-item";
      readonly key: string;
      readonly item: OverviewMainSessionItem;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    }
  | { readonly kind: "running-empty"; readonly key: string }
  | { readonly kind: "quota-section"; readonly key: string }
  | { readonly kind: "completed-header"; readonly key: string }
  | {
      readonly kind: "completed-item";
      readonly key: string;
      readonly item: OverviewMainSessionItem;
      readonly isFirst: boolean;
    }
  | { readonly kind: "completed-empty"; readonly key: string }
  | { readonly kind: "board-card"; readonly key: string; readonly item: OverviewMainSessionItem };

const OVERVIEW_MAX_WIDTH_STYLE = {
  width: "100%" as const,
  maxWidth: 720,
  alignSelf: "center" as const,
};

function renderOverviewScrollComponent(props: ComponentProps<typeof ScreenScrollView>) {
  return <ScreenScrollView {...props} maxContentWidth={null} />;
}

const overviewKeyExtractor = (item: OverviewListItem) => item.key;
const overviewGetItemType = (item: OverviewListItem) => item.kind;

const INLINE_APPROVAL_DETAIL_LIMIT = 320;

function formatCompactRunningTimer(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}

function overviewStatusColors(tokens: GlimmerDepthTokens) {
  const { isDark } = tokens;
  return {
    running: {
      text: tokens.accentText,
      badge: tokens.chipActiveBg,
      border: isDark ? "#2E5981" : "#A7C9EC",
      surface: isDark ? "#18283A" : "#F2F8FF",
    },
    waiting: {
      text: tokens.warn,
      badge: isDark ? "#48351E" : "#FFEDCC",
      border: isDark ? "#6D532F" : "#E5C791",
      surface: isDark ? "#2C261D" : "#FFFAF0",
    },
    error: {
      text: isDark ? tokens.paceOverText : tokens.delText,
      badge: isDark ? "#492A2D" : "#FCE5E5",
      border: isDark ? "#71434A" : "#E9B9B9",
      surface: isDark ? "#302224" : "#FFF6F6",
    },
    completed: {
      text: tokens.t3,
      badge: tokens.sheet2,
      border: tokens.line,
      surface: tokens.sheet,
    },
  };
}

function OverviewStatusBadge(props: {
  readonly status: OverviewBucketKind;
  readonly colors: ReturnType<typeof overviewStatusColors>[OverviewBucketKind];
}) {
  const gt = useGT();
  const label = {
    running: gt("In progress"),
    waiting: gt("Waiting for approval"),
    error: gt("Failed"),
    completed: gt("Completed"),
  }[props.status];
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: props.colors.badge,
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 3,
      }}
    >
      <Text style={{ color: props.colors.text, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

function OverviewInlineApprovalCard(props: {
  readonly item: OverviewMainSessionItem;
  readonly projectLabel: string;
  readonly machineLabel?: string | null | undefined;
  readonly providerVisual: OverviewThreadProviderVisual;
  readonly productName: string;
  readonly appearance: MobileThemeAppearance;
  readonly nowMs: number;
  readonly zh: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const statusColors = overviewStatusColors(tokens).waiting;
  const targetThread = props.item.approvalThread ?? props.item.thread;
  const ref = { environmentId: targetThread.environmentId, threadId: targetThread.id };
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const allowed = useEnvironmentScope(targetThread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const approval = requests?.approvals[0] ?? null;
  const detail = approval?.detail?.trim();
  const parsedDetail =
    detail && detail.length <= INLINE_APPROVAL_DETAIL_LIMIT ? approvalTextParts(detail) : null;
  const commandText =
    detail?.slice(0, INLINE_APPROVAL_DETAIL_LIMIT) ||
    approval?.reason?.trim() ||
    targetThread.runtime?.lastError?.trim() ||
    null;

  const canInlineApprove =
    allowed &&
    approval !== null &&
    approval.responseCapability === "live" &&
    parsedDetail !== null &&
    parsedDetail.hiddenLength === 0 &&
    !parsedDetail.parts.some((part) => part.named) &&
    !approval.fullAccessOverride &&
    !approval.pushHooks;

  const hasSessionOption =
    !approval?.options || approval.options.some((option) => option.decision === "acceptForSession");

  const handleDecision = async (decision: ProviderApprovalDecision) => {
    if (!canInlineApprove || busy || !approval) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setBusy(true);
    setErrorText(null);
    await respond({
      environmentId: targetThread.environmentId,
      input: { threadId: targetThread.id, requestId: approval.requestId, decision },
    })
      .catch((cause: unknown) =>
        setErrorText(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusy(false));
  };

  const timestampMs = Date.parse(targetThread.pendingRequestCreatedAt ?? targetThread.updatedAt);

  return (
    <View
      testID={`overview-approval-card-${props.item.key}`}
      style={{
        borderRadius: 20,
        backgroundColor: statusColors.surface,
        borderWidth: 1,
        borderColor: statusColors.border,
        padding: 14,
        gap: 10,
        ...tokens.cardShadow,
      }}
    >
      <View style={{ gap: 6 }}>
        <OverviewStatusBadge status="waiting" colors={statusColors} />
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
            <ProviderIcon
              provider={props.providerVisual.provider}
              iconUrl={props.providerVisual.iconUrl}
              size={14}
            />
            <Text numberOfLines={1} style={{ fontSize: 12.5, color: tokens.t2, flexShrink: 1 }}>
              {[props.projectLabel, props.machineLabel, props.productName]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }]}>
            {formatNaturalRelativeTime(timestampMs, props.nowMs, props.zh)}
          </Text>
        </View>

        <Text
          numberOfLines={2}
          style={{ fontSize: 15, fontWeight: "600", color: tokens.t1, lineHeight: 20 }}
        >
          {displayThreadTitle(props.item.thread.title, m)}
        </Text>

        {commandText ? (
          <View
            style={{
              borderRadius: 13,
              backgroundColor: tokens.sheet2,
              paddingHorizontal: 11,
              paddingVertical: 9,
            }}
          >
            <Text
              numberOfLines={canInlineApprove ? undefined : 2}
              className="font-mono"
              style={{ fontSize: 13, color: tokens.t1 }}
            >
              {commandText}
            </Text>
          </View>
        ) : null}
      </View>

      {errorText ? <Text style={{ fontSize: 12, color: tokens.delText }}>{errorText}</Text> : null}

      {!canInlineApprove ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            testID="overview-approval-review"
            accessibilityRole="button"
            onPress={props.onOpen}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              borderRadius: 13,
              backgroundColor: tokens.accent,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.82 : 1,
            })}
          >
            <Text style={{ fontSize: 14, fontWeight: "600", color: tokens.accentFg }}>
              {gt("Open to review")}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            testID="overview-approve-decline"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleDecision("decline")}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 14,
              borderRadius: 13,
              backgroundColor: tokens.sheet2,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy ? 0.45 : pressed ? 0.8 : 1,
            })}
          >
            <Text style={{ fontSize: 14, fontWeight: "500", color: tokens.delText }}>
              {gt("Decline", { $context: "verb, rejects the approval request" })}
            </Text>
          </Pressable>

          {hasSessionOption ? (
            <Pressable
              testID="overview-approve-session"
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleDecision("acceptForSession")}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                paddingHorizontal: 10,
                borderRadius: 13,
                backgroundColor: tokens.sheet2,
                alignItems: "center",
                justifyContent: "center",
                opacity: busy ? 0.45 : pressed ? 0.8 : 1,
              })}
            >
              <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: "500", color: tokens.t1 }}>
                {gt("Allow for session")}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            testID="overview-approve-once"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleDecision("accept")}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: 13,
              backgroundColor: tokens.accent,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy ? 0.45 : pressed ? 0.82 : 1,
            })}
          >
            <Text
              numberOfLines={1}
              style={{ fontSize: 14, fontWeight: "600", color: tokens.accentFg }}
            >
              {gt("Run once")}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

export function OverviewScreen(props: OverviewScreenProps) {
  const gt = useGT();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const m = useMessages();
  const navigation = useNavigation();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const { themeAppearance, statusFoxEnabled } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const statusColors = overviewStatusColors(tokens);
  const screenActive = useTabScreenActive();
  const fileTransfer = useFileTransferActionState(Platform.OS === "android" && screenActive);
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const { environments, isReady } = useEnvironments();
  const retryEnvironment = useRetryEnvironment();
  const [retryingConnections, setRetryingConnections] = useState(false);

  const [viewMode, setViewMode] = useState<OverviewViewMode>(props.initialViewMode ?? "list");
  const handleChangeViewMode = (mode: OverviewViewMode) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setViewMode(mode);
  };

  const [boardFilter, setBoardFilter] = useState<BoardFilterKey>("all");
  const [quotaEnvironmentId, setQuotaEnvironmentId] = useState<EnvironmentId | null>(null);

  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );
  const nowMs = useNowMinuteMs(screenActive);
  const tPool = useCodexQuotaPoolText();
  const shells = useThreadShells();
  const projects = useProjects();
  const select = useSelectWorkspaceDetail();

  const snapshot = useMemo(() => buildOverviewUnifiedSnapshot(shells), [shells]);

  const projectByKey = useMemo(() => {
    const map = new Map<string, (typeof projects)[number]>();
    for (const project of projects) {
      map.set(`${String(project.environmentId)}:${String(project.id)}`, project);
    }
    return map;
  }, [projects]);

  const machineContext = buildMobileMachineContext(
    environments,
    shells.map((thread) => thread.environmentId),
  );
  const connectedEnvironments = machineContext.connectedComputerEnvironments;
  const phoneLocal = environments.find((env) => isPhoneLocalEnvironmentId(env.environmentId));
  const hasPairedComputers = machineContext.computerEnvironments.length > 0;
  const computerStatus =
    connectedEnvironments.length > 0
      ? gt("Connected {count} computers", { count: connectedEnvironments.length })
      : hasPairedComputers
        ? gt("Computers offline")
        : gt("No computers paired");
  const enabledEnvironments = machineContext.computerEnvironments.filter(
    (env) => env.entry?.enabled !== false,
  );
  const quotaEnvironment =
    connectedEnvironments.find((env) => env.environmentId === quotaEnvironmentId) ??
    connectedEnvironments[0];
  const quotaServerConfig: ServerConfig | null = quotaEnvironment
    ? (presentationsWithProviders.get(quotaEnvironment.environmentId)?.serverConfig ?? null)
    : null;

  const quotaOverview = buildThreadQuotaOverview({
    providers: quotaServerConfig?.providers ?? [],
    settings: quotaServerConfig?.settings,
    usageLimitSources: quotaServerConfig?.usageLimitSources,
    activeSelection: null,
    now: nowMs,
    connected: connectedEnvironments.length > 0,
    t: tPool,
  });
  const quotaSummary = buildQuotaPaceSummary(quotaOverview);

  const openThread = (thread: EnvironmentThreadShell) => {
    void Haptics.selectionAsync().catch(() => undefined);
    select({
      name: "Thread",
      params: { environmentId: String(thread.environmentId), threadId: String(thread.id) },
    });
  };

  const providerInfoFor = (thread: EnvironmentThreadShell) => {
    const providers =
      presentationsWithProviders.get(thread.environmentId)?.serverConfig?.providers ?? [];
    const visual = resolveOverviewThreadProviderVisual(providers, thread);
    const productName = resolveAgentProductName({
      provider: visual.provider,
      iconUrl: visual.iconUrl,
      modelSlug: thread.modelSelection?.model,
    });
    return { visual, productName };
  };

  const projectLabelFor = (thread: EnvironmentThreadShell): string => {
    const project = projectByKey.get(`${String(thread.environmentId)}:${String(thread.projectId)}`);
    return resolveOverviewProjectLabel(project, m);
  };

  const machineLabelFor = (thread: EnvironmentThreadShell): string | null =>
    resolveSingleMachineLabel({ environmentId: thread.environmentId, context: machineContext }, m);

  const heroTitle =
    snapshot.counts.running > 0 && snapshot.counts.waiting > 0
      ? gt("{running} running, {waiting} waiting for approval", {
          running: snapshot.counts.running,
          waiting: snapshot.counts.waiting,
        })
      : snapshot.counts.waiting > 0
        ? gt("{waiting} waiting for approval", { waiting: snapshot.counts.waiting })
        : snapshot.counts.running > 0
          ? gt("{running} in progress", { running: snapshot.counts.running })
          : gt("All quiet right now");

  const heroFoxPose =
    snapshot.counts.waiting > 0 ? "approval" : snapshot.counts.running > 0 ? "work" : "idle";

  const visibleBoardItems = snapshot[boardFilter];

  const handleRetryConnections = () => {
    if (retryingConnections || enabledEnvironments.length === 0) return;
    setRetryingConnections(true);
    void Promise.allSettled(
      enabledEnvironments.map((env) => retryEnvironment(env.environmentId)),
    ).finally(() => setRetryingConnections(false));
  };

  const listItems = useMemo<readonly OverviewListItem[]>(() => {
    if (viewMode === "board") {
      return visibleBoardItems.map((item) => ({
        kind: "board-card",
        key: `board:${item.key}`,
        item,
      }));
    }

    const rows: OverviewListItem[] = [
      { kind: "waiting-header", key: "section:waiting", count: snapshot.counts.waiting },
    ];
    if (snapshot.waiting.length > 0) {
      snapshot.waiting.forEach((item, index) => {
        rows.push({
          kind: "waiting-item",
          key: `waiting:${item.key}`,
          item,
          isLast: index === snapshot.waiting.length - 1,
        });
      });
    } else {
      rows.push({ kind: "waiting-empty", key: "empty:waiting" });
    }

    if (snapshot.error.length > 0) {
      rows.push({ kind: "error-header", key: "section:error" });
      snapshot.error.forEach((item, index) => {
        rows.push({
          kind: "error-item",
          key: `error:${item.key}`,
          item,
          isLast: index === snapshot.error.length - 1,
        });
      });
    }

    rows.push({ kind: "running-header", key: "section:running", count: snapshot.counts.running });
    if (snapshot.running.length > 0) {
      snapshot.running.forEach((item, index) => {
        rows.push({
          kind: "running-item",
          key: `running:${item.key}`,
          item,
          isFirst: index === 0,
          isLast: index === snapshot.running.length - 1,
        });
      });
    } else {
      rows.push({ kind: "running-empty", key: "empty:running" });
    }

    rows.push({ kind: "quota-section", key: "section:quota" });

    rows.push({ kind: "completed-header", key: "section:completed" });
    if (snapshot.completed.length > 0) {
      const recentCompleted = snapshot.completed.slice(0, 5);
      recentCompleted.forEach((item, index) => {
        rows.push({
          kind: "completed-item",
          key: `completed:${item.key}`,
          item,
          isFirst: index === 0,
        });
      });
    } else {
      rows.push({ kind: "completed-empty", key: "empty:completed" });
    }

    return rows;
  }, [snapshot, viewMode, visibleBoardItems]);

  const listHeader = (
    <View
      style={[OVERVIEW_MAX_WIDTH_STYLE, { gap: 16, paddingBottom: viewMode === "board" ? 12 : 16 }]}
    >
      {Platform.OS !== "ios" && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}
          >
            <DrawerMenuButton />
            <Pressable
              accessibilityRole="button"
              onPress={() => pushSettings(navigation, "SettingsEnvironments")}
              style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 }}
            >
              <GlimmerBrandStar size={20} color={tokens.accent} />
              <Text
                style={{ fontSize: 17, fontWeight: "700", color: tokens.t1, letterSpacing: -0.2 }}
              >
                {gt("Glimmer", { $context: "app brand name" })}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  marginLeft: 2,
                  flexShrink: 1,
                }}
              >
                <NeutralStatusMark kind="device" appearance={themeAppearance} size={13} />
                <Text
                  numberOfLines={1}
                  style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}
                >
                  {phoneLocal && !hasPairedComputers ? gt("Phone Local") : computerStatus}
                </Text>
              </View>
            </Pressable>
          </View>

          <IconButton
            accessibilityLabel={fileTransfer.accessibilityLabel}
            icon="arrow.left.arrow.right"
            variant={fileTransfer.highlighted ? "primary" : "tonal"}
            onPress={() => navigation.navigate("FileTransfer")}
          />
          <Pressable
            testID="overview-new-thread-btn"
            accessibilityRole="button"
            accessibilityLabel={gt("New thread")}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              startNewTask();
            }}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 9999,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: tokens.pillBg,
              borderWidth: 1,
              borderColor: tokens.line,
              opacity: pressed ? 0.78 : 1,
              ...tokens.cardShadow,
            })}
          >
            <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
              <Path
                d="M11 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V9"
                stroke={tokens.t1}
                strokeWidth={1.55}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Path
                d="M15.4 2.8a1.6 1.6 0 0 1 2.2 2.2L10.3 12.3 7.5 13l.7-2.8 7.2-7.4Z"
                stroke={tokens.t1}
                strokeWidth={1.55}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </Pressable>
        </View>
      )}

      {/* Hero summary + 2x pixel fox + List / Board view switcher */}
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 2 }}>
          <Text
            testID="overview-hero-title"
            accessibilityRole="header"
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 22,
                fontWeight: "700",
                color: tokens.t1,
                letterSpacing: -0.4,
                flexShrink: 1,
              },
            ]}
          >
            {heroTitle}
          </Text>
          {statusFoxEnabled ? <GlimmerPixelFox pose={heroFoxPose} scale={2} flipX /> : null}
        </View>

        <View
          testID="overview-view-switcher"
          style={{
            flexDirection: "row",
            backgroundColor: tokens.sheet2,
            borderRadius: 12,
            padding: 3,
            gap: 3,
          }}
        >
          {(["list", "board"] as const).map((mode) => {
            const selected = viewMode === mode;
            return (
              <Pressable
                key={mode}
                testID={`overview-mode-${mode}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => handleChangeViewMode(mode)}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 44,
                  paddingVertical: 8,
                  paddingHorizontal: 8,
                  borderRadius: 9,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: selected ? tokens.sheet : "transparent",
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.3}
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 13.5,
                      fontWeight: selected ? "600" : "500",
                      color: selected ? tokens.t1 : tokens.t2,
                    },
                  ]}
                >
                  {mode === "list"
                    ? gt("Overview")
                    : gt("Board ({count})", { count: snapshot.counts.total })}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {isReady && phoneLocal ? (
        <View
          testID="overview-phone-local"
          style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
        >
          <SymbolView name="iphone" size={15} tintColor={tokens.t2} />
          <Text style={{ fontSize: 14, color: tokens.t2 }}>{gt("Phone Local")}</Text>
        </View>
      ) : null}

      {/* Offline / empty connection strip */}
      {isReady && connectedEnvironments.length === 0 ? (
        <View
          style={{
            borderRadius: 20,
            backgroundColor: tokens.sheet,
            borderWidth: 1,
            borderColor: tokens.line,
            padding: 14,
            gap: 10,
            ...tokens.cardShadow,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <NeutralStatusMark kind="device" appearance={themeAppearance} size={15} />
            <Text style={{ fontSize: 14, fontWeight: "600", color: tokens.t1 }}>
              {computerStatus}
            </Text>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {enabledEnvironments.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                disabled={retryingConnections}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  handleRetryConnections();
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 44,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  backgroundColor: tokens.accent,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: retryingConnections ? 0.5 : pressed ? 0.82 : 1,
                })}
              >
                <Text style={{ fontSize: 14, fontWeight: "600", color: tokens.accentFg }}>
                  {retryingConnections ? gt("Reconnecting…") : gt("Reconnect")}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                pushSettings(navigation, "SettingsEnvironments");
              }}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                paddingHorizontal: 10,
                borderRadius: 12,
                backgroundColor: tokens.sheet2,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ fontSize: 14, fontWeight: "500", color: tokens.t1 }}>
                {gt("Manage computers")}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {viewMode === "board" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {(
            [
              { id: "all" as const, label: gt("All"), count: snapshot.counts.total },
              {
                id: "waiting" as const,
                label: gt("Waiting for approval"),
                count: snapshot.counts.waiting,
              },
              {
                id: "running" as const,
                label: gt("In progress"),
                count: snapshot.counts.running,
              },
              {
                id: "error" as const,
                label: gt("Failed"),
                count: snapshot.counts.error,
              },
              {
                id: "completed" as const,
                label: gt("Completed"),
                count: snapshot.counts.completed,
              },
            ] as const
          ).map((chip) => {
            const active = boardFilter === chip.id;
            return (
              <Pressable
                key={chip.id}
                testID={`board-filter-${chip.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setBoardFilter(chip.id);
                }}
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 9999,
                  backgroundColor: active ? tokens.chipActiveBg : tokens.sheet2,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "500",
                    color: active ? tokens.chipActiveFg : tokens.t2,
                  }}
                >
                  {chip.label}
                </Text>
                <Text
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 12,
                      fontWeight: "600",
                      color: active ? tokens.chipActiveFg : tokens.t1,
                    },
                  ]}
                >
                  {chip.count}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );

  const listEmptyComponent =
    viewMode === "board" ? (
      <View
        style={[
          OVERVIEW_MAX_WIDTH_STYLE,
          {
            borderRadius: 20,
            backgroundColor: tokens.sheet,
            borderWidth: 1,
            borderColor: tokens.line,
            padding: 18,
            alignItems: "center",
          },
        ]}
      >
        <Text style={{ fontSize: 14, color: tokens.t3 }}>{gt("No sessions in this view")}</Text>
      </View>
    ) : null;

  const renderOverviewItem = ({ item: row }: LegendListRenderItemProps<OverviewListItem>) => {
    switch (row.kind) {
      case "waiting-header":
        return (
          <View
            style={[
              OVERVIEW_MAX_WIDTH_STYLE,
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 2,
                marginBottom: 8,
              },
            ]}
          >
            <NeutralStatusMark kind="approval" appearance={themeAppearance} size={13} />
            <Text style={{ fontSize: 13.5, fontWeight: "600", color: tokens.t2 }}>
              {gt("Waiting for approval")}
            </Text>
            {row.count > 0 ? (
              <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t3 }]}>
                {`· ${row.count}`}
              </Text>
            ) : null}
          </View>
        );

      case "waiting-item": {
        const targetThread = row.item.approvalThread ?? row.item.thread;
        const { visual, productName } = providerInfoFor(targetThread);
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { marginBottom: row.isLast ? 16 : 10 }]}>
            <OverviewInlineApprovalCard
              item={row.item}
              projectLabel={projectLabelFor(row.item.thread)}
              machineLabel={machineLabelFor(row.item.thread)}
              providerVisual={visual}
              productName={productName}
              appearance={themeAppearance}
              nowMs={nowMs}
              zh={zh}
              onOpen={() => openThread(targetThread)}
            />
          </View>
        );
      }

      case "waiting-empty":
        return (
          <View
            style={[
              OVERVIEW_MAX_WIDTH_STYLE,
              {
                borderRadius: 16,
                backgroundColor: tokens.sheet,
                borderWidth: 1,
                borderColor: tokens.line,
                paddingHorizontal: 14,
                paddingVertical: 12,
                marginBottom: 16,
              },
            ]}
          >
            <Text style={{ fontSize: 13.5, color: tokens.t3 }}>
              {gt("Nothing waiting for approval")}
            </Text>
          </View>
        );

      case "error-header":
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { marginBottom: 8 }]}>
            <Text style={{ fontSize: 13.5, fontWeight: "600", color: tokens.t2 }}>
              {gt("Failed")}
            </Text>
          </View>
        );

      case "error-item": {
        const target = row.item.failedThread ?? row.item.thread;
        const machineLabel = machineLabelFor(target);
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { marginBottom: row.isLast ? 16 : 8 }]}>
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(target)}
              style={{
                minHeight: 44,
                justifyContent: "center",
                borderRadius: 16,
                backgroundColor: statusColors.error.surface,
                borderColor: statusColors.error.border,
                borderWidth: 1,
                paddingHorizontal: 14,
                paddingVertical: 10,
                gap: 4,
              }}
            >
              <OverviewStatusBadge status="error" colors={statusColors.error} />
              <Text numberOfLines={2} style={{ fontSize: 14, color: tokens.t1 }}>
                {displayThreadTitle(target.title, m)}
              </Text>
              {machineLabel ? (
                <Text numberOfLines={1} style={{ fontSize: 12.5, color: tokens.t2 }}>
                  {machineLabel}
                </Text>
              ) : null}
              {target.runtime?.lastError ? (
                <Text numberOfLines={2} style={{ fontSize: 12.5, color: tokens.delText }}>
                  {target.runtime.lastError}
                </Text>
              ) : null}
            </Pressable>
          </View>
        );
      }

      case "running-header":
        return (
          <View
            style={[
              OVERVIEW_MAX_WIDTH_STYLE,
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 2,
                marginBottom: 8,
              },
            ]}
          >
            <NeutralStatusMark kind="running" appearance={themeAppearance} size={13} />
            <Text
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { fontSize: 13.5, fontWeight: "600", color: tokens.t2 },
              ]}
            >
              {gt("In progress · {count}", { count: row.count })}
            </Text>
          </View>
        );

      case "running-item": {
        const { item, isFirst, isLast } = row;
        const { visual, productName } = providerInfoFor(item.thread);
        const projectLabel = projectLabelFor(item.thread);
        const startedAt = resolveThreadWorkingStartedAt(item.thread);
        const startedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
        const elapsedMs = Number.isFinite(startedMs) ? Math.max(0, nowMs - startedMs) : null;
        const elapsedLabel =
          elapsedMs !== null
            ? elapsedMs < 3_600_000
              ? formatCompactRunningTimer(elapsedMs)
              : formatNaturalDuration(elapsedMs, zh)
            : null;
        const subAgentsNote =
          item.subtasks.length > 0 ? gt("{count} subtasks", { count: item.subtasks.length }) : null;

        return (
          <View
            style={[
              OVERVIEW_MAX_WIDTH_STYLE,
              {
                backgroundColor: statusColors.running.surface,
                borderLeftWidth: 1,
                borderRightWidth: 1,
                borderTopWidth: isFirst ? 1 : 0,
                borderBottomWidth: isLast ? 1 : 0,
                borderColor: statusColors.running.border,
                borderTopLeftRadius: isFirst ? 20 : 0,
                borderTopRightRadius: isFirst ? 20 : 0,
                borderBottomLeftRadius: isLast ? 20 : 0,
                borderBottomRightRadius: isLast ? 20 : 0,
                paddingHorizontal: 14,
                marginBottom: isLast ? 16 : 0,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(item.thread)}
              style={({ pressed }) => ({
                minHeight: 54,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                borderTopWidth: isFirst ? 0 : 1,
                borderTopColor: tokens.line,
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <ProviderIcon provider={visual.provider} iconUrl={visual.iconUrl} size={16} />
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, fontSize: 15, fontWeight: "500", color: tokens.t1 }}
                  >
                    {displayThreadTitle(item.thread.title, m)}
                  </Text>
                </View>
                <Text numberOfLines={1} style={{ fontSize: 13, color: tokens.t2 }}>
                  {[projectLabel, machineLabelFor(item.thread), productName, subAgentsNote]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <OverviewStatusBadge status="running" colors={statusColors.running} />
                  {elapsedLabel ? (
                    <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t3 }]}>
                      {elapsedLabel}
                    </Text>
                  ) : null}
                </View>
                <SymbolView
                  name="chevron.right"
                  size={12}
                  tintColor={tokens.t3}
                  type="monochrome"
                />
              </View>
            </Pressable>
          </View>
        );
      }

      case "running-empty":
        return (
          <View
            style={[
              OVERVIEW_MAX_WIDTH_STYLE,
              {
                borderRadius: 20,
                backgroundColor: tokens.sheet,
                borderWidth: 1,
                borderColor: tokens.line,
                paddingHorizontal: 14,
                paddingVertical: 13,
                marginBottom: 16,
                ...tokens.cardShadow,
              },
            ]}
          >
            <Text style={{ fontSize: 13.5, color: tokens.t3 }}>{gt("No active sessions")}</Text>
          </View>
        );

      case "quota-section":
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { gap: 8, marginBottom: 16 }]}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 2,
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: tokens.t2 }}>
                {gt("Subscription quota")}
              </Text>
              {formatQuotaResetPhrase(quotaSummary.soonestResetMs, zh) ? (
                <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t3 }]}>
                  {formatQuotaResetPhrase(quotaSummary.soonestResetMs, zh)}
                </Text>
              ) : null}
            </View>

            {connectedEnvironments.length > 1 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {connectedEnvironments.map((environment) => (
                  <Chip
                    key={environment.environmentId}
                    label={environment.label ?? String(environment.environmentId)}
                    selected={environment.environmentId === quotaEnvironment?.environmentId}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setQuotaEnvironmentId(environment.environmentId);
                    }}
                  />
                ))}
              </View>
            ) : quotaEnvironment?.label ? (
              <Text style={{ fontSize: 12.5, color: tokens.t3 }}>{quotaEnvironment.label}</Text>
            ) : null}

            <Pressable
              testID="overview-quota-card"
              accessibilityRole="button"
              onPress={() =>
                pushSettings(navigation, "SettingsUsage", {
                  environmentId: quotaEnvironment?.environmentId,
                })
              }
              style={({ pressed }) => ({
                borderRadius: 20,
                backgroundColor: tokens.sheet,
                borderWidth: 1,
                borderColor: tokens.line,
                paddingHorizontal: 15,
                paddingVertical: 14,
                opacity: pressed ? 0.85 : 1,
                ...tokens.cardShadow,
              })}
            >
              <SubscriptionQuotaTrackList
                summary={quotaSummary}
                appearance={themeAppearance}
                variant="inline"
              />
            </Pressable>
          </View>
        );

      case "completed-header":
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { marginBottom: 6 }]}>
            <Text
              style={{
                fontSize: 13.5,
                fontWeight: "600",
                color: tokens.t2,
                paddingHorizontal: 2,
              }}
            >
              {gt("Recently completed")}
            </Text>
          </View>
        );

      case "completed-item": {
        const { item, isFirst } = row;
        const { visual } = providerInfoFor(item.thread);
        const projectLabel = projectLabelFor(item.thread);
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { paddingHorizontal: 2 }]}>
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(item.thread)}
              style={({ pressed }) => ({
                minHeight: 46,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: tokens.line,
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <ProviderIcon provider={visual.provider} iconUrl={visual.iconUrl} size={16} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 14.5, color: tokens.t1 }}>
                  {displayThreadTitle(item.thread.title, m)}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 13, color: tokens.t3, maxWidth: "52%" },
                ]}
              >
                {[
                  projectLabel,
                  machineLabelFor(item.thread),
                  formatNaturalRelativeTime(item.updatedAtMs, nowMs, zh),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </Pressable>
          </View>
        );
      }

      case "completed-empty":
        return (
          <View style={[OVERVIEW_MAX_WIDTH_STYLE, { paddingHorizontal: 2, paddingVertical: 13 }]}>
            <Text style={{ fontSize: 13.5, color: tokens.t3 }}>
              {gt("No completed sessions yet")}
            </Text>
          </View>
        );

      case "board-card": {
        const { item } = row;
        const { visual, productName } = providerInfoFor(item.thread);
        const projectLabel = projectLabelFor(item.thread);
        const colors = statusColors[item.bucket];

        return (
          <View
            testID={`board-card-${item.key}`}
            style={[
              OVERVIEW_MAX_WIDTH_STYLE,
              {
                borderRadius: 20,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
                overflow: "hidden",
                marginBottom: 10,
                ...tokens.cardShadow,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => openThread(item.thread)}
              style={({ pressed }) => ({
                padding: 14,
                gap: 6,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 12.5, color: tokens.t2, flexShrink: 1 }}
                  >
                    {[projectLabel, machineLabelFor(item.thread), productName]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
                <ProviderIcon provider={visual.provider} iconUrl={visual.iconUrl} size={15} />
              </View>

              <Text
                numberOfLines={2}
                style={{
                  fontSize: 15,
                  fontWeight: "600",
                  color: tokens.t1,
                  lineHeight: 20,
                }}
              >
                {displayThreadTitle(item.thread.title, m)}
              </Text>

              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <OverviewStatusBadge status={item.bucket} colors={colors} />
                <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }]}>
                  {formatNaturalRelativeTime(item.updatedAtMs, nowMs, zh)}
                </Text>
              </View>
            </Pressable>

            {/* Attached subtasks nested directly beneath parent main session */}
            {item.subtasks.length > 0 ? (
              <View
                style={{
                  borderTopWidth: 1,
                  borderTopColor: tokens.line,
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  gap: 6,
                }}
              >
                {item.subtasks.map((subtask) => {
                  const subProvider = providerInfoFor(subtask);
                  const running = classifyDrawerThreadStatus(subtask) === "running";
                  return (
                    <Pressable
                      key={String(subtask.id)}
                      accessibilityRole="button"
                      accessibilityHint={running ? gt("In progress") : undefined}
                      onPress={() => openThread(subtask)}
                      style={({ pressed }) => ({
                        minHeight: 44,
                        paddingVertical: 6,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        opacity: pressed ? 0.72 : 1,
                      })}
                    >
                      <View
                        style={{
                          flex: 1,
                          minWidth: 0,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 7,
                          paddingLeft: 8,
                        }}
                      >
                        <ProviderIcon
                          provider={subProvider.visual.provider}
                          iconUrl={subProvider.visual.iconUrl}
                          size={14}
                        />
                        <Text
                          numberOfLines={1}
                          style={{ flex: 1, fontSize: 13.5, color: tokens.t2 }}
                        >
                          {[displayThreadTitle(subtask.title, m), machineLabelFor(subtask)]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </View>
                      {running ? (
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: statusColors.running.text,
                          }}
                        />
                      ) : null}
                      <SymbolView
                        name="chevron.right"
                        size={11}
                        tintColor={tokens.t3}
                        type="monochrome"
                      />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      }
    }
  };

  const listExtraData = useMemo(
    () => ({
      nowMs,
      themeAppearance,
      presentationsWithProviders,
      projectByKey,
      machineContext,
      quotaSummary,
      quotaEnvironmentId: quotaEnvironment?.environmentId ?? null,
      connectedCount: connectedEnvironments.length,
      zh,
    }),
    [
      connectedEnvironments.length,
      machineContext,
      nowMs,
      presentationsWithProviders,
      projectByKey,
      quotaEnvironment?.environmentId,
      quotaSummary,
      themeAppearance,
      zh,
    ],
  );

  const body = (
    <View
      testID={viewMode === "board" ? "overview-board-view" : undefined}
      className="flex-1 bg-screen"
    >
      <LegendList
        renderScrollComponent={renderOverviewScrollComponent}
        data={listItems}
        renderItem={renderOverviewItem}
        keyExtractor={overviewKeyExtractor}
        getItemType={overviewGetItemType}
        estimatedItemSize={96}
        recycleItems
        extraData={listExtraData}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmptyComponent}
        className="flex-1 bg-screen"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: Platform.OS === "ios" ? 6 : Math.max(insets.top, 8) + 6,
          paddingBottom: Math.max(workspace?.bottomClearance ?? 24, insets.bottom + 24),
        }}
      />
    </View>
  );
  return (
    <>
      {Platform.OS === "ios" && (
        <WorkspacePageBar
          title={gt("Board", { $context: "navigation tab, panoramic task board" })}
          actions={[
            {
              icon: "desktopcomputer",
              accessibilityLabel: gt("Environments"),
              onPress: () => pushSettings(navigation, "SettingsEnvironments"),
            },
            {
              icon: "square.and.pencil",
              accessibilityLabel: gt("New thread"),
              onPress: startNewTask,
            },
          ]}
        />
      )}
      {body}
    </>
  );
}
