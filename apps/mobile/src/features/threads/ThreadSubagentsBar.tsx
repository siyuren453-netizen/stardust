import { useAtomValue } from "@effect/atom-react";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  buildThreadSubagentRows,
  type ThreadSubagentDisplayStatus,
  type ThreadSubagentModelLabelFormatter,
  type ThreadSubagentRowModel,
} from "@t3tools/client-runtime/state/thread-subagent-rows";
import {
  isOrchestrationV2WorkActive,
  NodeId,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { formatMobileModelDisplayName } from "../../lib/modelOptions";
import { useServerConfigs, useThreadRelationshipShells } from "../../state/entities";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { orchestrationEnvironment } from "../../state/orchestration";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { subagentThreadTarget, type SubagentThreadTarget } from "./threadAgentsPresentation";
import { isBoostThreadSubagent } from "./threadSubagentSummary";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";

const STATUS_TEXT_CLASS: Readonly<Record<ThreadSubagentDisplayStatus, string>> = {
  running: "text-foreground",
  needs_user: "text-warning-foreground",
  completed: "text-foreground-muted",
  failed: "text-danger-foreground",
  stopped: "text-foreground-muted",
};

function statusDotColor(
  status: ThreadSubagentDisplayStatus,
  tokens: GlimmerDepthTokens,
  themeVariables: MobileThemeVariables,
): string {
  switch (status) {
    case "running":
      return tokens.ok;
    case "needs_user":
      return themeVariables["--color-warning-foreground"] ?? tokens.warn;
    case "failed":
      return themeVariables["--color-danger-foreground"] ?? tokens.bad;
    case "completed":
    case "stopped":
      return themeVariables["--color-foreground-muted"] ?? tokens.t3;
  }
}

function formatCompactMmSs(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}

function CompactSubagentTimer(props: {
  readonly elapsedAgent: ThreadSubagentRowModel["elapsedAgent"];
  readonly color: string;
}) {
  const active = isOrchestrationV2WorkActive(props.elapsedAgent.status);
  const nowMs = useVisibleSecondClock(active);
  const elapsedMs = deriveSubagentElapsedMs(props.elapsedAgent, nowMs);
  if (elapsedMs === null || elapsedMs === 0) return null;
  return (
    <AppText
      textRole="micro"
      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 11, color: props.color }]}
    >
      {formatCompactMmSs(elapsedMs)}
    </AppText>
  );
}

export const formatMobileSubagentModelLabel: ThreadSubagentModelLabelFormatter = ({
  rawModel,
  modelSlug,
  modelLabel,
  providerModel,
}) => formatMobileModelDisplayName(modelSlug ?? rawModel, providerModel) ?? modelLabel;

/** Leaf timer component so ticking seconds never re-renders the row or parent list. */
function MobileSubagentElapsed(props: {
  readonly elapsedAgent: ThreadSubagentRowModel["elapsedAgent"];
}) {
  const active = isOrchestrationV2WorkActive(props.elapsedAgent.status);
  const nowMs = useVisibleSecondClock(active);
  const messages = useMessages();
  const elapsedMs = deriveSubagentElapsedMs(props.elapsedAgent, nowMs);
  if (elapsedMs === null || elapsedMs === 0) return null;
  return (
    <AppText textRole="micro" className="shrink-0 tabular-nums text-foreground-muted">
      {formatDuration(elapsedMs, messages)}
    </AppText>
  );
}

/** Static provider badge with a non-animated status dot (avoids continuous GPU repaints). */
function ThreadSubagentStaticAvatar(props: {
  readonly row: Pick<
    ThreadSubagentRowModel,
    | "driver"
    | "providerDisplayName"
    | "providerIconUrl"
    | "accentColor"
    | "showInstanceBadge"
    | "statusKind"
  >;
  readonly appearance: MobileThemeAppearance;
}) {
  const { row, appearance } = props;
  const { themeVariables } = useAppearancePreferences();
  const tokens = useGlimmerDepthTokens(appearance);
  const dotColor = statusDotColor(row.statusKind, tokens, themeVariables);
  const surfaceColor = themeVariables["--color-card"] ?? tokens.surfaceCard;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="relative h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-subtle"
      style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: tokens.hairline }}
    >
      {row.showInstanceBadge ? (
        <ProviderInstanceIcon
          provider={row.driver}
          iconUrl={row.providerIconUrl}
          displayName={row.providerDisplayName}
          accentColor={row.accentColor}
          showBadge
          size={13}
          surfaceColor={surfaceColor}
        />
      ) : (
        <ProviderIcon provider={row.driver} iconUrl={row.providerIconUrl} size={13} />
      )}
      <View
        style={{
          position: "absolute",
          right: -1.5,
          bottom: -1.5,
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: dotColor,
          borderWidth: 1.5,
          borderColor: surfaceColor,
        }}
      />
    </View>
  );
}

export function ThreadSubagentRowCard(props: {
  readonly row: ThreadSubagentRowModel;
  readonly appearance: MobileThemeAppearance;
  readonly canOpen: boolean;
  readonly openHint?: string | undefined;
  readonly onOpen?: (() => void) | undefined;
  readonly onStop?: ((row: ThreadSubagentRowModel) => void) | undefined;
  readonly isStopping?: boolean | undefined;
  readonly variant?: "inline" | "sheet" | undefined;
  readonly depth?: number | undefined;
  readonly isBoost?: boolean | undefined;
}) {
  const {
    row,
    appearance,
    canOpen,
    openHint,
    onOpen,
    onStop,
    isStopping = false,
    variant = "inline",
    depth = 1,
    isBoost = false,
  } = props;
  const gt = useGT();
  const showStop = row.stopMode !== null && onStop !== undefined;
  const normalizedDepth = Math.max(1, Math.trunc(depth));
  const indentLeft = Math.min(3, normalizedDepth - 1) * 14;
  const showBoostBadge = isBoost || isBoostThreadSubagent({ origin: row.origin, title: row.title });

  const rowBody = (
    <>
      <ThreadSubagentStaticAvatar row={row} appearance={appearance} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="min-w-0 flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1">
            {normalizedDepth >= 2 ? (
              <AppText
                textRole="micro"
                className="shrink-0 rounded bg-subtle px-1 py-0.5 font-t3-medium text-foreground-muted"
              >
                {`L${normalizedDepth}`}
              </AppText>
            ) : null}
            {showBoostBadge ? (
              <AppText
                textRole="micro"
                className="shrink-0 rounded bg-subtle px-1 py-0.5 font-t3-medium text-primary-text"
              >
                {"/boost"}
              </AppText>
            ) : null}
            <AppText
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-medium text-[13px] leading-[17px] text-foreground"
            >
              {row.title}
            </AppText>
          </View>
          <View className="shrink-0 flex-row items-center gap-1.5">
            <AppText
              textRole="micro"
              numberOfLines={1}
              className={cn("shrink-0 font-t3-medium", STATUS_TEXT_CLASS[row.statusKind])}
            >
              {row.statusLabel}
            </AppText>
            <MobileSubagentElapsed elapsedAgent={row.elapsedAgent} />
          </View>
        </View>
        {row.modelDisplay || row.activityText ? (
          <View className="min-w-0 flex-row items-center gap-1">
            {row.modelDisplay ? (
              <AppText
                textRole="micro"
                numberOfLines={1}
                className={cn(
                  "text-foreground-secondary",
                  row.activityText ? "max-w-[54%] shrink-0" : "min-w-0 flex-1",
                )}
              >
                {row.modelDisplay}
              </AppText>
            ) : null}
            {row.modelDisplay && row.activityText ? (
              <AppText
                textRole="micro"
                accessibilityElementsHidden
                importantForAccessibility="no"
                className="shrink-0 text-foreground-muted"
              >
                ·
              </AppText>
            ) : null}
            {row.activityText ? (
              <AppText
                textRole="micro"
                numberOfLines={1}
                className={cn(
                  "min-w-0 flex-1",
                  row.statusKind === "failed"
                    ? "text-danger-foreground"
                    : row.statusKind === "needs_user"
                      ? "text-warning-foreground"
                      : "text-foreground-muted",
                )}
              >
                {row.activityText}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
      {canOpen && onOpen ? (
        <SymbolView
          name="chevron.right"
          size={10}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      ) : null}
    </>
  );

  return (
    <View
      testID={`thread-subagent-row-${row.id}`}
      className={cn(
        "min-w-0 flex-row items-center",
        variant === "sheet" && "rounded-[14px] border border-border-subtle bg-card",
      )}
      style={
        variant === "sheet"
          ? {
              borderWidth: StyleSheet.hairlineWidth,
              borderCurve: "continuous",
              marginLeft: indentLeft,
            }
          : indentLeft > 0
            ? { marginLeft: indentLeft }
            : undefined
      }
    >
      {canOpen && onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Open {title}", {
            title: row.title,
            $context: "subagent row aria-label",
          })}
          accessibilityHint={openHint}
          onPress={onOpen}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2.5 px-3 py-2 active:opacity-75"
        >
          {rowBody}
        </Pressable>
      ) : (
        <View className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2.5 px-3 py-2">
          {rowBody}
        </View>
      )}
      {showStop ? (
        <View className="shrink-0 pr-2.5 pl-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Stop {title}", {
              title: row.title,
              $context: "subagent stop button aria-label",
            })}
            disabled={isStopping}
            onPress={() => onStop(row)}
            hitSlop={8}
            className={cn(
              "min-h-[28px] items-center justify-center rounded-full bg-danger px-2.5 py-1 active:opacity-70",
              isStopping && "opacity-50",
            )}
          >
            <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
              {isStopping
                ? gt("Stopping...", { $context: "subagent stopping state" })
                : gt("Stop", { $context: "verb, stops a subagent" })}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export interface ThreadSubagentsControllerInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs?:
    | ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>
    | undefined;
  readonly turnItems?: ThreadStructure["turnItems"] | undefined;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask> | undefined;
  readonly runIsLive?: boolean | undefined;
  readonly canOperateThread?: boolean | undefined;
  readonly isStoppingBackgroundWork?: boolean | undefined;
  readonly onStopBackgroundWork?: (() => Promise<void>) | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly serverSettings?:
    | Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">
    | null
    | undefined;
  readonly childShells?: ReadonlyArray<OrchestrationV2ThreadShell> | undefined;
  readonly onOpenTarget?:
    | ((target: SubagentThreadTarget, title: string, row: ThreadSubagentRowModel) => void)
    | undefined;
  readonly onStopSubagent?: ((row: ThreadSubagentRowModel) => Promise<void>) | undefined;
}

export interface ThreadSubagentsController {
  readonly inlineRows: ReadonlyArray<ThreadSubagentRowModel>;
  readonly allRows: ReadonlyArray<ThreadSubagentRowModel>;
  readonly stoppingRowId: string | null;
  readonly resolveRowTarget: (row: ThreadSubagentRowModel) => SubagentThreadTarget | null;
  readonly openRow: (row: ThreadSubagentRowModel) => void;
  readonly stopRow: (row: ThreadSubagentRowModel) => Promise<void>;
  readonly isRowStopping: (row: ThreadSubagentRowModel) => boolean;
}

export function useThreadSubagentsController(
  input: ThreadSubagentsControllerInput,
): ThreadSubagentsController {
  const gt = useGT();
  const resolveMessages = useMessages();
  const openLinkedThread = useOpenLinkedThread();
  const openLinkedRead = useOpenLinkedThreadRead();
  const [stoppingRowId, setStoppingRowId] = useState<string | null>(null);

  const serverConfigs = useServerConfigs();
  const envConfig = serverConfigs.get(input.environmentId) ?? null;
  const providers = input.providers ?? envConfig?.providers ?? [];
  const serverSettings = input.serverSettings ?? envConfig?.settings ?? null;
  const relationshipShells = useThreadRelationshipShells(
    input.childShells === undefined
      ? { environmentId: input.environmentId, threadId: input.threadId }
      : null,
  );
  const childShells = input.childShells ?? relationshipShells;
  const hasRemoteSubagent = input.subagents.some((subagent) => subagent.remoteChild !== undefined);
  const providersByEnvironment = hasRemoteSubagent
    ? new Map(
        [...serverConfigs.entries()].map(([envId, config]) => [envId, config.providers] as const),
      )
    : undefined;

  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow, {
    reportFailure: false,
  });
  const canOperateWorkflowPermission = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(input.environmentId),
  );
  const canOperateThread = input.canOperateThread ?? false;
  const canOperateWorkflow = canOperateThread && canOperateWorkflowPermission;

  const sharedInput = {
    threadId: input.threadId,
    subagents: input.subagents,
    runs: input.runs,
    turnItems: input.turnItems,
    childShells,
    pendingBackgroundTasks: input.pendingBackgroundTasks,
    providers,
    providersByEnvironment,
    serverSettings,
    runIsLive: input.runIsLive ?? false,
    canOperateThread,
    canOperateWorkflow,
    resolveMessages,
    formatModelLabel: formatMobileSubagentModelLabel,
  };

  const inlineRows = buildThreadSubagentRows({ ...sharedInput, scope: "inline" });
  const allRows = buildThreadSubagentRows({ ...sharedInput, scope: "all" });

  const reach = useLinkedThreadReach(input.environmentId, allRows);

  const resolveRowTarget = (row: ThreadSubagentRowModel): SubagentThreadTarget | null =>
    subagentThreadTarget(row, input.environmentId, reach.ownConnection, reach.isLinked);

  const openRow = (row: ThreadSubagentRowModel) => {
    const target = resolveRowTarget(row);
    if (target === null) return;
    void Haptics.selectionAsync().catch(() => undefined);
    Keyboard.dismiss();
    if (input.onOpenTarget) {
      input.onOpenTarget(target, row.title, row);
      return;
    }
    if (target.linked !== undefined) {
      openLinkedRead(target, target.linked, row.title, {
        source: { environmentId: input.environmentId, threadId: input.threadId },
      });
      return;
    }
    openLinkedThread({
      environmentId: String(target.environmentId),
      threadId: String(target.threadId),
    });
  };

  const stopRow = async (row: ThreadSubagentRowModel) => {
    if (stoppingRowId !== null) return;
    void Haptics.selectionAsync().catch(() => undefined);
    if (input.onStopSubagent) {
      setStoppingRowId(row.id);
      await input.onStopSubagent(row);
      setStoppingRowId(null);
      return;
    }
    if (row.stopMode === "background") {
      if (!input.onStopBackgroundWork) return;
      setStoppingRowId(row.id);
      await input.onStopBackgroundWork();
      setStoppingRowId(null);
      return;
    }
    if (row.subagentId === null) return;
    setStoppingRowId(row.id);
    if (row.stopMode === "workflow") {
      const result = await stopWorkflowCommand({
        environmentId: input.environmentId,
        input: { threadId: row.threadId, subagentId: NodeId.make(row.subagentId) },
      });
      setStoppingRowId(null);
      if (result._tag === "Failure") {
        Dialog.alert(gt("Could not stop workflow"));
      }
      return;
    }
    const result = await interruptTurn({
      environmentId: input.environmentId,
      input: { threadId: row.threadId, subagentId: row.subagentId },
    });
    setStoppingRowId(null);
    if (result._tag === "Failure") {
      Dialog.alert(gt("Could not stop subagent"));
    }
  };

  const isRowStopping = (row: ThreadSubagentRowModel) =>
    stoppingRowId === row.id ||
    (row.stopMode === "background" && (input.isStoppingBackgroundWork ?? false));

  return {
    inlineRows,
    allRows,
    stoppingRowId,
    resolveRowTarget,
    openRow,
    stopRow,
    isRowStopping,
  };
}

export interface ThreadSubagentsBarProps {
  readonly appearance: MobileThemeAppearance;
  readonly rows: ReadonlyArray<ThreadSubagentRowModel>;
  readonly onOpenAgents: () => void;
}

export function ThreadSubagentsBar(props: ThreadSubagentsBarProps) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const running = props.rows.filter((row) => row.statusKind === "running");
  const current = running[0] ?? props.rows.find((row) => row.isActive) ?? props.rows[0];
  if (!current) return null;

  const dotColor =
    current.statusKind === "running"
      ? tokens.ok
      : current.statusKind === "needs_user"
        ? tokens.warn
        : current.statusKind === "failed"
          ? tokens.bad
          : tokens.t3;
  const summary =
    running.length > 0
      ? gt("Subagents {total} · {running} running", {
          total: props.rows.length,
          running: running.length,
        })
      : gt("Subagents {total}", { total: props.rows.length });
  return (
    <Pressable
      testID="thread-subagents-bar"
      accessibilityRole="button"
      accessibilityLabel={`${summary} · ${current.title}`}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        props.onOpenAgents();
      }}
      style={({ pressed }) => ({
        alignSelf: "stretch",
        minHeight: 46,
        borderRadius: 16,
        borderCurve: "continuous",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.hairline,
        backgroundColor: tokens.surfaceCard,
        paddingHorizontal: 12,
        paddingVertical: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 8,
          borderCurve: "continuous",
          backgroundColor: tokens.surfaceSubtle,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <ProviderIcon
          provider={current.driver}
          iconUrl={current.providerIconUrl}
          displayName={current.providerDisplayName}
          size={15}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: dotColor,
              flexShrink: 0,
            }}
          />
          <AppText
            numberOfLines={1}
            style={{ flex: 1, fontSize: 13, fontWeight: "600", color: tokens.t1 }}
          >
            {current.title}
          </AppText>
        </View>
        <AppText numberOfLines={1} style={{ fontSize: 11, color: tokens.t2 }}>
          {summary}
          {running.length === 0 ? ` · ${current.statusLabel}` : ""}
        </AppText>
      </View>
      <CompactSubagentTimer elapsedAgent={current.elapsedAgent} color={tokens.t3} />
      <SymbolView name="chevron.right" size={11} tintColor={tokens.t3} type="monochrome" />
    </Pressable>
  );
}
