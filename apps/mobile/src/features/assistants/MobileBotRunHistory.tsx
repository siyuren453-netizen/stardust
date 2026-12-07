import { useMemo, useSyncExternalStore } from "react";
import { useGT, useLocale } from "gt-react-native";
import { Pressable, View } from "react-native";
import {
  buildBotRunTree,
  type BotBackgroundRunRecord,
  type BotRunPage,
  type BotRunTreeNode,
} from "@t3tools/shared/custom/orca-bot-types";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AppText } from "../../components/ui/AppText";
import type { BotHomeClient } from "../../custom/botHomeClient";
import { useThreadShells } from "../../state/entities";
import { BotAction, BotSection } from "./MobileBotSheetControls";

function RunRow({
  run,
  openThread,
}: {
  run: BotBackgroundRunRecord;
  openThread: (id: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const triggers = {
    schedule: gt("Scheduled run"),
    tidy: gt("Tidy up memory"),
    look_around: gt("Look around the project"),
    group: gt("Group wake-up"),
    delegated: gt("Delegated task"),
    manual: gt("Manual run"),
  };
  const statuses = {
    running: gt("Running"),
    completed: gt("Run completed"),
    failed: gt("Run failed"),
    cancelled: gt("Run cancelled"),
  };
  const title = run.trigger === "tidy" || run.trigger === "look_around";
  const started = new Date(run.startedAt);
  const seconds =
    run.finishedAt === null
      ? null
      : Math.max(0, Math.round((Date.parse(run.finishedAt) - started.getTime()) / 1_000));
  const contents = (
    <>
      <View className="flex-row items-start justify-between gap-2">
        <AppText className="flex-1 font-t3-semibold text-foreground">
          {title ? triggers[run.trigger] : run.title}
        </AppText>
        <View className="rounded-full bg-subtle px-2 py-0.5">
          <AppText className="text-xs text-foreground">{statuses[run.status]}</AppText>
        </View>
      </View>
      <AppText className="text-xs text-foreground-muted">
        {[
          title ? null : triggers[run.trigger],
          started.toLocaleString(locale),
          seconds === null ? null : gt("{count} sec", { count: seconds }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </AppText>
      {run.error || run.summary ? (
        <AppText className="text-sm text-foreground">{run.error ?? run.summary}</AppText>
      ) : null}
    </>
  );
  const threadId = run.threadId;
  return threadId ? (
    <Pressable
      accessibilityRole="button"
      className="gap-1 rounded-xl bg-card p-3"
      onPress={() => openThread(threadId)}
    >
      {contents}
    </Pressable>
  ) : (
    <View className="gap-1 rounded-xl bg-card p-3">{contents}</View>
  );
}

function TaskTree({
  nodes,
  openThread,
}: {
  nodes: readonly BotRunTreeNode[];
  openThread: (id: string) => void;
}) {
  return (
    <View className="ml-2 border-l border-border pl-2">
      {nodes.map((node) => (
        <View key={node.threadId}>
          <Pressable
            accessibilityRole="button"
            className="min-h-11 justify-center px-2"
            onPress={() => openThread(node.threadId)}
          >
            <AppText numberOfLines={2} className="text-sm text-foreground">
              {node.title}
            </AppText>
          </Pressable>
          {node.children.length > 0 ? (
            <TaskTree nodes={node.children} openThread={openThread} />
          ) : null}
        </View>
      ))}
    </View>
  );
}

function createRunStore(botApi: BotHomeClient, botId: string) {
  let snapshot: { page?: BotRunPage; failed: boolean } = { failed: false };
  let reload: (() => void) | undefined;
  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      let stop: (() => void) | undefined;
      const start = () => {
        stop?.();
        stop = botApi.watchRuns(
          botId,
          (page) => {
            snapshot = { page, failed: false };
            notify();
          },
          () => {
            snapshot = { ...snapshot, failed: true };
            notify();
          },
        );
      };
      reload = start;
      start();
      return () => {
        stop?.();
        reload = undefined;
      };
    },
    reload: () => reload?.(),
  };
}

export function MobileBotRunHistory({
  botApi,
  botId,
  root,
  openThread,
}: {
  botApi: BotHomeClient;
  botId: string;
  root: EnvironmentThreadShell;
  openThread: (id: string) => void;
}) {
  const gt = useGT();
  const store = useMemo(() => createRunStore(botApi, botId), [botApi, botId]);
  const { page, failed } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const threads = useThreadShells().filter(
    (thread) => thread.environmentId === root.environmentId && !thread.deletedAt,
  );
  const roots = new Set<string>([root.id]);
  const parents = new Map<string, Omit<BotRunTreeNode, "children">>();
  for (const thread of threads) {
    if (thread.assistantConversationOf === root.id) roots.add(thread.id);
    const parentThreadId =
      thread.delegatedFrom?.environmentId === root.environmentId
        ? thread.delegatedFrom.threadId
        : thread.lineage?.relationshipToParent === "subagent"
          ? thread.lineage.parentThreadId
          : null;
    if (parentThreadId)
      parents.set(thread.id, { threadId: thread.id, parentThreadId, title: thread.title });
  }
  const entries = [...parents.values()].filter((node) => {
    const visited = new Set([node.threadId]);
    let parent = node.parentThreadId;
    while (parent && !visited.has(parent)) {
      if (roots.has(parent)) return true;
      visited.add(parent);
      parent = parents.get(parent)?.parentThreadId ?? null;
    }
    return false;
  });
  const tree = buildBotRunTree(entries, page?.tree);
  return (
    <View className="gap-3">
      {failed ? (
        <>
          <AppText>{gt("Could not load run history")}</AppText>
          <BotAction label={gt("Try again")} onPress={store.reload} />
        </>
      ) : !page || page.runs.length === 0 ? (
        <AppText>{page ? gt("No runs yet") : gt("Loading…")}</AppText>
      ) : null}
      {page?.runs.map((run) => (
        <RunRow key={run.id} run={run} openThread={openThread} />
      ))}
      {tree.length > 0 ? (
        <BotSection title={gt("Derived tasks")}>
          <TaskTree nodes={tree} openThread={openThread} />
        </BotSection>
      ) : null}
    </View>
  );
}
