import { approvalTextParts } from "@t3tools/client-runtime/state/thread-requests";
import { PageAction } from "../../components/ui/PageAction";
import {
  formatOverviewLocationLabel,
  overviewActivity,
  readThreadProjectionOnce,
  resolveOverviewProjectLabel,
  resolveOverviewThreadProviderVisual,
  summarizeAttentionThread,
  type OverviewThreadProviderVisual,
} from "./overviewActivity";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  type EnvironmentThreadShell,
  resolveThreadWorkingStartedAt,
} from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope, MessageId } from "@t3tools/contracts";
import {
  canResumeThread,
  deriveResumableRunId,
} from "@t3tools/client-runtime/state/thread-execution";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable, View } from "react-native";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { buildThreadFeed } from "../../lib/threadActivity";
import {
  buildMobileFailureRetryTurnInput,
  findMobileRetrySourceUserMessage,
} from "../../custom/FailureDiagnosticCard";
import { useUnreadFileTransferCount } from "../../custom/useFileTransferBadge";
import { useNowMinuteMs } from "../../lib/clock";
import { formatMobileModelDisplayName } from "../../lib/modelOptions";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { HomeGlimmerQuotaSummary } from "./HomeGlimmerQuotaCard";

function Group({
  title,
  count,
  children,
  action,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-1.5 px-1.5">
        <Text className="font-t3-semibold text-sm text-foreground-secondary">{title}</Text>
        <Text className="flex-1 text-sm text-foreground-muted">{count}</Text>
        {action}
      </View>
      <View className="overflow-hidden rounded-2xl border border-border bg-card">{children}</View>
    </View>
  );
}

function RowAction({
  label,
  onPress,
  primary,
  disabled,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={`min-h-9 flex-1 items-center justify-center rounded-full px-2 ${primary ? "bg-inline-skill-background" : "bg-subtle-strong"} ${disabled ? "opacity-50" : ""}`}
    >
      <Text
        className={
          primary
            ? "font-t3-semibold text-sm text-primary-text"
            : "font-t3-semibold text-sm text-foreground"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

function AttentionInlineApproval({
  thread,
  allowed,
  open,
  onCollapse,
  onFailure,
}: {
  thread: EnvironmentThreadShell;
  allowed: boolean;
  open: () => void;
  onCollapse: () => void;
  onFailure: (message: string | null) => void;
}) {
  const gt = useGT();
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const [busy, setBusy] = useState(false);
  const approval = requests?.approvals[0];
  const approvalText = approval?.detail ? approvalTextParts(approval.detail) : null;
  const inline =
    approval?.responseCapability === "live" &&
    !approvalText?.hiddenLength &&
    !approvalText?.parts.some((part) => part.named) &&
    !approval.fullAccessOverride &&
    !approval.pushHooks &&
    !approval.options?.some((o) => o.warning) &&
    (!approval.options ||
      ["accept", "decline"].every((decision) =>
        approval.options?.some((o) => o.decision === decision),
      ));
  const detailText = approval?.detail ?? approval?.reason ?? null;

  const submitDecision = async (decision: "accept" | "decline") => {
    if (!allowed || busy || !inline || !approval) return;
    setBusy(true);
    onFailure(null);
    await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, requestId: approval.requestId, decision },
    })
      .then(() => onCollapse())
      .catch((cause: unknown) => onFailure(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false));
  };

  return (
    <View className="ml-10 mt-2 gap-2">
      {requests === null ? (
        <Text className="text-xs text-foreground-muted">{gt("Loading…")}</Text>
      ) : detailText ? (
        <Text numberOfLines={3} className="text-xs leading-4 text-foreground-secondary">
          {detailText}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        {inline ? (
          <>
            <RowAction
              label={gt("Decline")}
              disabled={busy || !allowed}
              onPress={() => void submitDecision("decline")}
            />
            <RowAction
              label={gt("Approve")}
              primary
              disabled={busy || !allowed}
              onPress={() => void submitDecision("accept")}
            />
          </>
        ) : (
          <>
            <RowAction label={gt("Hide")} onPress={onCollapse} />
            <RowAction label={gt("View details")} primary onPress={open} />
          </>
        )}
      </View>
    </View>
  );
}

async function buildOnDemandFailureRetryInput(
  thread: EnvironmentThreadShell,
  fallbackText: string,
) {
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  const projection = await readThreadProjectionOnce({
    subscribe: (listener) =>
      appAtomRegistry.subscribe(environmentThreadDetails.stateAtom(ref), listener, {
        immediate: true,
      }),
  });
  const resumable = projection ? deriveResumableRunId(projection, thread.runtime) : null;
  const previous = projection
    ? findMobileRetrySourceUserMessage(
        buildThreadFeed(projection.visibleTurnItems, {
          attempts: projection.attempts,
          nodes: projection.nodes,
        }).flatMap((entry) =>
          entry.type === "message" && entry.message.role === "user" ? [entry.message] : [],
        ),
        projection.runs,
      )
    : null;
  return buildMobileFailureRetryTurnInput({
    threadId: thread.id,
    messageId: MessageId.make(uuidv4()),
    modelSelection: thread.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    resumableRunId: resumable,
    canResume: projection !== null && !!resumable && canResumeThread(projection, resumable, false),
    sourceUserMessage: previous,
    fallbackText,
  });
}

function AttentionRow({
  thread,
  locationLabel,
  providerVisual,
  showBottomBorder,
  open,
  now,
}: {
  thread: EnvironmentThreadShell;
  locationLabel?: string | null;
  providerVisual: OverviewThreadProviderVisual;
  showBottomBorder: boolean;
  open: () => void;
  now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const retry = useAtomCommand(threadEnvironment.startTurn);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const summary = summarizeAttentionThread(thread, locationLabel);
  const failed = summary.kind === "error";
  const showInlineApproval = reviewOpen && summary.canReviewInline && allowed;

  const handleRetry = () => {
    if (!allowed || busy || !failed) return;
    setBusy(true);
    setFailure(null);
    const fallbackText = gt("Retry the previous step.");
    void buildOnDemandFailureRetryInput(thread, fallbackText)
      .then((input) => retry({ environmentId: thread.environmentId, input }))
      .catch((cause: unknown) => setFailure(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false));
  };

  const timestampMs = Date.parse(summary.timestamp);
  const minutes = Number.isFinite(timestampMs)
    ? Math.max(0, Math.floor((now - timestampMs) / 60000))
    : 0;
  const statusLabel = failed
    ? gt("Error")
    : summary.kind === "approval"
      ? gt("Waiting for approval")
      : gt("Needs your input");

  return (
    <View
      className={`${showBottomBorder ? "border-b border-border " : ""}px-3.5 py-3 ${failed ? "" : "bg-warning"}`}
    >
      <Pressable accessibilityRole="button" onPress={open} className="flex-row items-center gap-3">
        <View
          className={`size-7 items-center justify-center rounded-full border-2 ${failed ? "border-danger-foreground" : "border-warning-foreground"}`}
        >
          <ProviderIcon
            provider={providerVisual.provider}
            iconUrl={providerVisual.iconUrl}
            size={16}
          />
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-base text-foreground">
            {displayThreadTitle(thread.title, m)}
          </Text>
          <Text
            numberOfLines={1}
            className={
              failed ? "text-sm text-danger-foreground" : "text-sm text-warning-foreground"
            }
          >
            {statusLabel}
            {summary.description ? (
              <Text className="text-foreground-muted">{` · ${summary.description}`}</Text>
            ) : null}
          </Text>
          {failed && summary.errorDetail ? (
            <Text numberOfLines={2} className="mt-0.5 text-xs leading-4 text-danger-foreground">
              {summary.errorDetail}
            </Text>
          ) : null}
        </View>
        <Text className="shrink-0 text-xs text-foreground-muted">
          {minutes ? gt("{minutes} min", { minutes }) : gt("Just now")}
        </Text>
      </Pressable>
      {failure ? (
        <Text accessibilityRole="alert" className="ml-10 text-sm text-danger-foreground">
          {failure}
        </Text>
      ) : null}
      {showInlineApproval ? (
        <AttentionInlineApproval
          thread={thread}
          allowed={allowed}
          open={open}
          onCollapse={() => setReviewOpen(false)}
          onFailure={setFailure}
        />
      ) : (
        <View className="ml-10 mt-2 flex-row gap-2">
          <RowAction label={gt("View details")} onPress={open} />
          {failed ? (
            <RowAction
              label={gt("Retry")}
              primary
              disabled={busy || !allowed}
              onPress={handleRetry}
            />
          ) : summary.canReviewInline && allowed ? (
            <RowAction
              label={gt("Review")}
              primary
              onPress={() => {
                setFailure(null);
                setReviewOpen(true);
              }}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

export function OverviewScreen({ onBoard }: { onBoard: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const screenActive = useTabScreenActive();
  const insets = useSafeAreaInsets();
  const badge = useUnreadFileTransferCount(screenActive);
  const { environments, isReady } = useEnvironments();
  const hasMultipleEnvironments = environments.length > 1;
  const environmentLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const env of environments) {
      map.set(String(env.environmentId), env.label);
    }
    return map;
  }, [environments]);
  const retryEnvironment = useRetryEnvironment();
  const [retryingConnections, setRetryingConnections] = useState(false);
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );
  const workspace = useWorkspaceTabs();
  const now = useNowMinuteMs(screenActive);
  const shells = useThreadShells();
  const { waiting, running } = useMemo(() => overviewActivity(shells), [shells]);
  const projects = useProjects();
  const select = useSelectWorkspaceDetail();
  const open = (t: EnvironmentThreadShell) =>
    select({ name: "Thread", params: { environmentId: t.environmentId, threadId: t.id } });
  const key = (t: EnvironmentThreadShell) => JSON.stringify([t.environmentId, t.id]);
  const empty = (label: string) => (
    <Text className="px-3.5 py-3 text-sm text-foreground-muted">{label}</Text>
  );
  const hasConnectedEnvironment = environments.some((e) => e.connection.phase === "connected");
  const enabledEnvironments = environments.filter((e) => e.entry.enabled);
  const isReconnecting = enabledEnvironments.some(
    (e) => e.connection.phase === "connecting" || e.connection.phase === "reconnecting",
  );
  const primaryHostLabel = enabledEnvironments[0]?.label ?? environments[0]?.label ?? "";
  const offlineTitle =
    environments.length === 0
      ? gt("No hosts connected")
      : enabledEnvironments.length === 0
        ? gt("Connections paused")
        : isReconnecting
          ? gt("Reconnecting…")
          : gt("All hosts offline");
  const offlineDescription =
    environments.length === 0
      ? gt("Pair a host running Glimmer to start and monitor sessions.")
      : enabledEnvironments.length === 0
        ? gt("All configured hosts are paused. Enable a host to reconnect.")
        : enabledEnvironments.length === 1
          ? gt("{host} is currently unreachable. Check that the host is awake and online.", {
              host: primaryHostLabel,
            })
          : gt("None of your {count} active hosts are currently reachable.", {
              count: enabledEnvironments.length,
            });
  const handleRetryConnections = () => {
    if (retryingConnections || enabledEnvironments.length === 0) return;
    setRetryingConnections(true);
    void Promise.allSettled(
      enabledEnvironments.map((env) => retryEnvironment(env.environmentId)),
    ).finally(() => {
      setRetryingConnections(false);
    });
  };
  const handleManageConnections = () => {
    openSettings(navigation, "SettingsEnvironments");
  };
  return (
    <ScreenScrollView
      className="flex-1 bg-screen"
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: insets.top + 6,
        gap: 18,
        paddingBottom: (workspace?.bottomClearance ?? 20) + 20,
      }}
    >
      <View className="flex-row items-center">
        <Text
          accessibilityRole="header"
          className="flex-1 pl-1 font-t3-bold text-[30px] text-foreground"
        >
          {gt("Overview")}
        </Text>
        <PageAction
          icon="arrow.left.arrow.right"
          label={gt("File Transfer")}
          badge={badge}
          onPress={() => navigation.navigate("FileTransfer")}
        />
        <PageAction icon="plus" label={gt("New chat")} onPress={startNewTask} />
      </View>
      {!isReady ? (
        empty(gt("Loading…"))
      ) : !hasConnectedEnvironment ? (
        <View
          accessibilityRole="summary"
          className="gap-2.5 rounded-2xl border border-border bg-card px-3.5 py-3"
        >
          <View className="flex-row items-start gap-2.5">
            <View className="mt-0.5 size-7 items-center justify-center rounded-full bg-subtle">
              <SymbolView
                name={isReconnecting ? "arrow.clockwise" : "wifi.slash"}
                size={14}
                tintColorClassName="accent-foreground-muted"
              />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-t3-semibold text-sm text-foreground">{offlineTitle}</Text>
              <Text className="text-xs leading-4 text-foreground-muted">{offlineDescription}</Text>
            </View>
          </View>
          <View className="flex-row gap-2">
            {enabledEnvironments.length > 0 ? (
              <RowAction
                label={retryingConnections ? gt("Retrying…") : gt("Retry connection")}
                primary
                disabled={retryingConnections}
                onPress={handleRetryConnections}
              />
            ) : null}
            <RowAction
              label={gt("Manage connections")}
              primary={enabledEnvironments.length === 0}
              onPress={handleManageConnections}
            />
          </View>
        </View>
      ) : null}
      <Group title={gt("Needs your input")} count={waiting.length}>
        {waiting.length
          ? waiting.map((thread, index) => {
              const project = projects.find(
                (p) => p.id === thread.projectId && p.environmentId === thread.environmentId,
              );
              const providers =
                presentationsWithProviders.get(thread.environmentId)?.serverConfig?.providers ?? [];
              const providerVisual = resolveOverviewThreadProviderVisual(providers, thread);
              const locationLabel = formatOverviewLocationLabel({
                project,
                environmentLabel: environmentLabelById.get(String(thread.environmentId)),
                hasMultipleEnvironments,
                resolve: m,
              });
              return (
                <AttentionRow
                  key={key(thread)}
                  thread={thread}
                  locationLabel={locationLabel}
                  providerVisual={providerVisual}
                  showBottomBorder={index < waiting.length - 1}
                  now={now}
                  open={() => open(thread)}
                />
              );
            })
          : empty(gt("Nothing needs your attention"))}
      </Group>
      <Group
        title={gt("In progress")}
        count={running.length}
        action={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Open task board")}
            hitSlop={4}
            onPress={onBoard}
            className="min-h-10 flex-row items-center gap-1 px-1.5 active:opacity-70"
          >
            <Text className="text-sm text-primary-text">
              {gt("Board", { $context: "navigation tab, panoramic task board" })}
            </Text>
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-primary" />
          </Pressable>
        }
      >
        {running.length
          ? running.map((thread, index) => {
              const project = projects.find(
                (p) => p.id === thread.projectId && p.environmentId === thread.environmentId,
              );
              const providers =
                presentationsWithProviders.get(thread.environmentId)?.serverConfig?.providers ?? [];
              const providerVisual = resolveOverviewThreadProviderVisual(providers, thread);
              const matchedProvider = providers.find(
                (candidate) =>
                  candidate.instanceId ===
                  (thread.runtime?.providerInstanceId ??
                    thread.modelSelection?.instanceId ??
                    thread.providerInstanceId),
              );
              const matchedModel = matchedProvider?.models.find(
                (candidate) =>
                  candidate.slug === thread.modelSelection?.model ||
                  candidate.aliases?.includes(thread.modelSelection?.model ?? ""),
              );
              const modelDisplayName = formatMobileModelDisplayName(
                thread.modelSelection?.model,
                matchedModel,
              );
              const projectLabel = resolveOverviewProjectLabel(project, m);
              const hostLabel = hasMultipleEnvironments
                ? (environmentLabelById.get(String(thread.environmentId)) ?? null)
                : null;
              const since = resolveThreadWorkingStartedAt(thread);
              const sinceMs = since ? Date.parse(since) : Number.NaN;
              const runningMinutes = Number.isFinite(sinceMs)
                ? Math.max(0, Math.floor((now - sinceMs) / 60000))
                : null;
              return (
                <Pressable
                  key={key(thread)}
                  accessibilityRole="button"
                  onPress={() => open(thread)}
                  className={`flex-row items-center gap-3 px-3.5 py-3 ${index < running.length - 1 ? "border-b border-border" : ""}`}
                >
                  <View className="size-7 items-center justify-center">
                    <ProviderIcon
                      provider={providerVisual.provider}
                      iconUrl={providerVisual.iconUrl}
                      size={18}
                    />
                  </View>
                  <RunningStatusRing appearance={themeAppearance} size={13} strokeWidth={1.8} />
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1} className="text-base text-foreground">
                      {displayThreadTitle(thread.title, m)}
                    </Text>
                    <Text numberOfLines={1} className="text-sm text-foreground-muted">
                      {[projectLabel, modelDisplayName, hostLabel].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                  {runningMinutes !== null ? (
                    <Text className="shrink-0 text-xs text-foreground-muted">
                      {runningMinutes > 0
                        ? gt("{minutes} min", { minutes: runningMinutes })
                        : gt("Just now")}
                    </Text>
                  ) : null}
                  <SymbolView
                    name="chevron.right"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              );
            })
          : empty(gt("No running tasks"))}
      </Group>
      <Group
        title={gt("Remaining quota")}
        action={
          <Pressable
            accessibilityRole="button"
            hitSlop={4}
            onPress={() => openSettings(navigation, "SettingsProviderAccounts")}
            className="min-h-10 justify-center px-1 active:opacity-70"
          >
            <Text className="text-sm text-primary-text">{gt("Switch account")}</Text>
          </Pressable>
        }
      >
        <HomeGlimmerQuotaSummary
          expanded
          visible={screenActive}
          appearance={themeAppearance}
          isRainyWindow={isRainyWindow}
          selectedEnvironmentId={null}
          onOpenUsage={() => openSettings(navigation, "SettingsUsage")}
        />
      </Group>
    </ScreenScrollView>
  );
}
