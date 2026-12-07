import { useAtomValue } from "@effect/atom-react";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
} from "@t3tools/client-runtime/state/subagentRuntime";
import type { ThreadTurnSubagents } from "@t3tools/client-runtime/state/thread-subagents";
import {
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type ThreadId,
} from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails, threadFamilies } from "../../state/threads";
import { useThreadShells } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { SubagentRow } from "./SubagentRow";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import { SubagentStopButton } from "./SubagentStopButton";
import { ThreadWorkflowGroup } from "./ThreadWorkflowGroup";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { subagentThreadTarget, type SubagentThreadTarget } from "./threadAgentsPresentation";
import {
  isBoostThreadSubagent,
  mergeThreadAllSubagents,
  type MergedThreadSubagents,
} from "./threadSubagentSummary";
import { useLinkedThreadReach } from "../../state/linkedThread";

import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

type AgentsTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

const EMPTY_TURN_SUBAGENTS_ATOM = Atom.make<ThreadTurnSubagents | null>(null).pipe(
  Atom.withLabel("mobile-thread-turn-subagents:empty"),
);

export function useThreadTurnSubagents(target: AgentsTarget | null): ThreadTurnSubagents | null {
  return useAtomValue(
    target === null
      ? EMPTY_TURN_SUBAGENTS_ATOM
      : environmentThreadDetails.turnSubagentsAtom(target),
  );
}

const EMPTY_MERGED_SUBAGENTS: MergedThreadSubagents = {
  subagents: [],
  totalCount: 0,
  liveCount: 0,
  depthBySubagentId: new Map(),
  parentSubagentIdBySubagentId: new Map(),
  boostSubagentIds: new Set(),
  hasBoost: false,
};

/** Returns all non-rolled-back subagents across turns plus delegated/subagent child threads. */
export function useThreadAllSubagents(target: AgentsTarget | null): MergedThreadSubagents {
  const targetEnvironmentId = target?.environmentId ?? null;
  const targetThreadId = target?.threadId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the active thread family so idle subagent children omitted from the mobile shell snapshot load on demand
  useEffect(() => {
    if (targetEnvironmentId === null || targetThreadId === null) return;
    return threadFamilies.mount(appAtomRegistry, targetEnvironmentId, targetThreadId);
  }, [targetEnvironmentId, targetThreadId]);

  const structure = useQuietThreadStructure(target);
  const shells = useThreadShells();
  const presentationById = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  return useMemo(() => {
    if (target === null) return EMPTY_MERGED_SUBAGENTS;
    const providersByEnvironment = new Map(
      [...presentationById.entries()].map(([envId, entry]) => [
        envId,
        entry.serverConfig?.providers ?? [],
      ]),
    );
    const environmentLabels = new Map(
      [...presentationById.entries()].map(([envId, entry]) => [envId, entry.entry.target.label]),
    );
    return mergeThreadAllSubagents({
      target,
      projection: structure?.projection,
      threads: shells,
      providersByEnvironment,
      environmentLabels,
    });
  }, [presentationById, shells, structure, target]);
}

export function ThreadAgentsSheet({ route }: StaticScreenProps<AgentsTarget>) {
  const target = route.params;
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const messages = useMessages();
  const merged = useThreadAllSubagents(target);
  const subagents = merged.subagents;
  const hasLiveAgent = merged.liveCount > 0;
  const workflowGroups = useMemo(
    () =>
      new Map(
        deriveWorkflowGroups(projectedSubagentsToRuntime(subagents), messages).map((group) => [
          group.workflow.id,
          group,
        ]),
      ),
    [messages, subagents],
  );

  const openChildThread = (child: SubagentThreadTarget, title: string | null = null) => {
    void Haptics.selectionAsync();
    if (child.linked !== undefined) {
      openLinkedRead(child, child.linked, title, { source: target, replace: true });
      return;
    }
    if (
      openInspector(target, {
        type: "thread",
        environmentId: child.environmentId,
        threadId: child.threadId,
      })
    )
      return;
    // Replace this leaf sheet so the child enters the workspace stack expected by Home's Back button.
    navigation.dispatch(
      StackActions.replace("Thread", {
        environmentId: child.environmentId,
        threadId: child.threadId,
      }),
    );
  };

  const content = (
    <ScrollView
      nestedScrollEnabled
      className="flex-1"
      // UIKit must inset content beneath the floating translucent iOS header.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="px-5 pb-6"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      {subagents.length === 0 ? (
        <Text className="pt-6 text-center text-sm text-foreground-muted">
          <T>No subagents in this thread yet.</T>
        </Text>
      ) : (
        subagents.map((subagent) => {
          const group = workflowGroups.get(subagent.id);
          const depth = merged.depthBySubagentId.get(subagent.id) ?? 1;
          const indentLeft = Math.min(3, Math.max(0, depth - 1)) * 14;
          const isBoost =
            merged.boostSubagentIds.has(subagent.id) || isBoostThreadSubagent(subagent);
          return group === undefined ? (
            <View
              key={subagent.id}
              className="border-b border-border"
              style={indentLeft > 0 ? { marginLeft: indentLeft } : undefined}
            >
              <AgentRow
                subagent={subagent}
                depth={depth}
                isBoost={isBoost}
                environmentId={target.environmentId}
                tickSeconds={hasLiveAgent}
                onOpen={openChildThread}
              />
            </View>
          ) : (
            <ThreadWorkflowGroup
              key={subagent.id}
              environmentId={target.environmentId}
              subagent={subagent}
              group={group}
              onOpen={(threadId) =>
                openChildThread({ environmentId: target.environmentId, threadId })
              }
            />
          );
        })
      )}
    </ScrollView>
  );

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt("Agents")} onClose={() => navigation.goBack()} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}

function AgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: OrchestrationV2Subagent;
  readonly depth?: number | undefined;
  readonly isBoost?: boolean | undefined;
  readonly tickSeconds: boolean;
  readonly onOpen: (child: SubagentThreadTarget, title: string | null) => void;
}) {
  const { subagent, depth = 1, isBoost = false } = props;
  const gt = useGT();
  const reach = useLinkedThreadReach(props.environmentId, [subagent]);
  const target = subagentThreadTarget(
    subagent,
    props.environmentId,
    reach.ownConnection,
    reach.isLinked,
  );

  const row = (
    <View className="py-3.5">
      {depth >= 2 || isBoost ? (
        <View className="mb-1 flex-row items-center gap-1.5">
          {depth >= 2 ? (
            <Text className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-t3-medium text-foreground-muted">
              {`L${depth}`}
            </Text>
          ) : null}
          {isBoost ? (
            <Text className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-t3-medium text-primary-text">
              {"/boost"}
            </Text>
          ) : null}
        </View>
      ) : null}
      <SubagentRow
        environmentId={props.environmentId}
        subagent={subagent}
        canOpenRemote={target !== null}
        elapsed={<AgentElapsed subagent={subagent} tickSeconds={props.tickSeconds} />}
      />
    </View>
  );

  const content =
    target === null ? (
      <View
        accessible
        className="min-w-0 flex-1"
        accessibilityHint={gt("Provider-managed agent. Its work appears in the transcript.")}
      >
        {row}
      </View>
    ) : (
      <Pressable
        accessibilityRole="link"
        accessibilityHint={
          target.linked === undefined
            ? gt("Opens this agent's thread")
            : gt("Opens a read-only view of this agent's thread on {label}", {
                label: target.linked.label,
              })
        }
        onPress={() => props.onOpen(target, subagent.title)}
        className="min-w-0 flex-1 active:opacity-70"
      >
        {row}
      </Pressable>
    );

  return (
    <View className="flex-row items-center">
      {content}
      <SubagentStopButton environmentId={props.environmentId} subagent={subagent} />
    </View>
  );
}

function AgentElapsed(props: {
  readonly subagent: OrchestrationV2Subagent;
  readonly tickSeconds: boolean;
}) {
  const elapsed = useSubagentElapsed(props.subagent, props.tickSeconds);
  return elapsed === null ? null : (
    <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">{elapsed}</Text>
  );
}

function useSubagentElapsed(
  subagent: Pick<OrchestrationV2Subagent, "status" | "startedAt" | "completedAt">,
  tickSeconds: boolean,
): string | null {
  const running = isOrchestrationV2WorkActive(subagent.status);
  const nowMs = useVisibleSecondClock(tickSeconds && running);
  const messages = useMessages();
  const elapsedMs = deriveSubagentElapsedMs(
    {
      status: subagent.status,
      startedAt: subagent.startedAt === null ? null : DateTime.formatIso(subagent.startedAt),
      completedAt: subagent.completedAt === null ? null : DateTime.formatIso(subagent.completedAt),
    },
    nowMs,
  );
  return elapsedMs === null || elapsedMs === 0 ? null : formatDuration(elapsedMs, messages);
}
