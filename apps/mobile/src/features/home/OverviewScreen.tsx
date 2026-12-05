import { approvalTextParts } from "@t3tools/client-runtime/state/thread-requests";
import { PageAction } from "../../components/ui/PageAction";
import { overviewActivity } from "./overviewActivity";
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
import { classifyBoardStatus } from "../../custom/panoramicBoard";
import { useUnreadFileTransferCount } from "../../custom/useFileTransferBadge";
import { useNowMinuteMs } from "../../lib/clock";
import { formatMobileModelDisplayName } from "../../lib/modelOptions";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { uuidv4 } from "../../lib/uuid";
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

function AttentionRow({
  thread,
  open,
  now,
}: {
  thread: EnvironmentThreadShell;
  open: () => void;
  now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const detail = useAtomValue(environmentThreadDetails.threadAtom(ref));
  const approval = requests?.approvals[0];
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const retry = useAtomCommand(threadEnvironment.startTurn);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const failed = classifyBoardStatus(thread).status === "error";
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
  const action = async (decision: "accept" | "decline" | "retry") => {
    if (!allowed || busy) return;
    setBusy(true);
    setFailure(null);
    const submit = async () => {
      if (decision === "retry" && detail && failed) {
        const resumable = deriveResumableRunId(detail.projection, thread.runtime);
        const feed = buildThreadFeed(detail.projection.visibleTurnItems, {
          attempts: detail.projection.attempts,
          nodes: detail.projection.nodes,
        });
        const previous = findMobileRetrySourceUserMessage(
          feed.flatMap((entry) =>
            entry.type === "message" && entry.message.role === "user" ? [entry.message] : [],
          ),
          detail.projection.runs,
        );
        await retry({
          environmentId: thread.environmentId,
          input: buildMobileFailureRetryTurnInput({
            threadId: thread.id,
            messageId: MessageId.make(uuidv4()),
            modelSelection: thread.modelSelection,
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            resumableRunId: resumable,
            canResume: !!resumable && canResumeThread(detail.projection, resumable, false),
            sourceUserMessage: previous,
            fallbackText: gt("Retry the previous step."),
          }),
        });
      } else if (decision !== "retry" && inline) {
        await respond({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, requestId: approval.requestId, decision },
        });
      }
    };
    await submit()
      .catch((cause: unknown) => setFailure(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false));
  };
  const minutes = Math.max(
    0,
    Math.floor((now - Date.parse(thread.pendingRequestCreatedAt ?? thread.updatedAt)) / 60000),
  );
  const description = failed ? thread.runtime?.lastError : (approval?.detail ?? approval?.reason);
  return (
    <View className={`border-b border-border px-3.5 py-3 ${failed ? "" : "bg-warning"}`}>
      <Pressable accessibilityRole="button" onPress={open} className="flex-row items-center gap-3">
        <View
          className={`size-7 items-center justify-center rounded-full border-2 ${failed ? "border-danger-foreground" : "border-warning-foreground"}`}
        >
          <ProviderIcon provider={thread.providerInstanceId} size={16} />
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
            {failed ? gt("Error") : approval ? gt("Waiting for approval") : gt("Needs your input")}
            {description ? (
              <Text className="text-foreground-muted">{` · ${description}`}</Text>
            ) : null}
          </Text>
        </View>
        <Text className="text-xs text-foreground-muted">
          {minutes ? gt("{minutes} min", { minutes }) : gt("Just now")}
        </Text>
      </Pressable>
      {failure ? (
        <Text accessibilityRole="alert" className="ml-10 text-sm text-danger-foreground">
          {failure}
        </Text>
      ) : null}
      <View className="ml-10 mt-2 flex-row gap-2">
        {inline && !failed ? (
          <>
            <RowAction
              label={gt("Decline")}
              disabled={busy || !allowed}
              onPress={() => void action("decline")}
            />
            <RowAction
              label={gt("Approve")}
              primary
              disabled={busy || !allowed}
              onPress={() => void action("accept")}
            />
          </>
        ) : (
          <>
            <RowAction label={gt("View details")} onPress={open} />
            {failed ? (
              <RowAction
                label={gt("Retry")}
                primary
                disabled={busy || !allowed || !detail}
                onPress={() => void action("retry")}
              />
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

export function OverviewScreen({ onBoard }: { onBoard: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const { themeAppearance } = useAppearancePreferences();
  const screenActive = useTabScreenActive();
  const insets = useSafeAreaInsets();
  const badge = useUnreadFileTransferCount(screenActive);
  const { environments, isReady } = useEnvironments();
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
      ? gt("Pair a host running T3 Code to start and monitor sessions.")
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
          ? waiting.map((thread) => (
              <AttentionRow key={key(thread)} thread={thread} now={now} open={() => open(thread)} />
            ))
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
          ? running.map((thread) => {
              const project = projects.find(
                (p) => p.id === thread.projectId && p.environmentId === thread.environmentId,
              );
              const providers =
                presentationsWithProviders.get(thread.environmentId)?.serverConfig?.providers ?? [];
              const matchedProvider = providers.find(
                (candidate) => candidate.instanceId === thread.modelSelection?.instanceId,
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
              const since = resolveThreadWorkingStartedAt(thread);
              return (
                <Pressable
                  key={key(thread)}
                  accessibilityRole="button"
                  onPress={() => open(thread)}
                  className="flex-row items-center gap-3 border-b border-border px-3.5 py-3"
                >
                  <View className="size-7 items-center justify-center">
                    <ProviderIcon provider={thread.providerInstanceId} size={18} />
                  </View>
                  <RunningStatusRing appearance={themeAppearance} size={13} strokeWidth={1.8} />
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1} className="text-base text-foreground">
                      {displayThreadTitle(thread.title, m)}
                    </Text>
                    <Text numberOfLines={1} className="text-sm text-foreground-muted">
                      {[project?.title, modelDisplayName].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                  {since ? (
                    <Text className="text-xs text-foreground-muted">
                      {gt("{minutes} min", {
                        minutes: Math.max(0, Math.floor((now - Date.parse(since)) / 60000)),
                      })}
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
          selectedEnvironmentId={null}
          onOpenUsage={() => openSettings(navigation, "SettingsUsage")}
        />
      </Group>
    </ScreenScrollView>
  );
}
