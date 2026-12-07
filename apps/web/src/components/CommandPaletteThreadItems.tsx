import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { normalizeSearchText } from "~/lib/utils";
import { uiText } from "../i18n";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { findForMessageMatch, openThreadFindOnQuery } from "./chat/threadFindStore";
import {
  claimThreadOpen,
  nextShownOrder,
  type EnvironmentThreadSearchMatch,
  type ShownOrder,
} from "@t3tools/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  PALETTE_MESSAGE_LIMIT,
  pickedQuery,
  rankMessageMatches,
} from "@t3tools/shared/paletteSearch";
import { requestSpotlightMatch } from "./chat/spotlightMatchBus";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { MessageSquareIcon } from "lucide-react";
import { createContext, use, useState } from "react";
import { useGT, useMessages } from "gt-react";

import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { useDelegatedUnderParent, useVisibleThreadShells } from "../state/entities";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useThreadSearch } from "../state/queries";
import { primaryServerProvidersAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useStableCallback } from "../hooks/useStableCallback";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatRelativeTimeLabel } from "../timestampFormat";
import type { SidebarThreadSummary } from "../types";
import {
  buildThreadActionItems,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "./CommandPalette.logic";
import { useEnvironmentLookups, useProjectLookups } from "./CommandPaletteLookups";
import { ThreadCommandSubtitle } from "./ThreadCommandSubtitle";
import {
  ThreadRowLeadingStatus,
  ThreadRowTrailingStatus,
  ThreadSearchPullRequestNumber,
} from "./ThreadStatusIndicators";
function useProviderEntryByEnvironmentAndInstanceId() {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const providersByEnvironment = useEnvironmentProviders();
  return new Map<string, ProviderInstanceEntry>(
    environments.flatMap((environment) => {
      const serverConfig = environment.serverConfig;
      const derived = deriveProviderInstanceEntries(
        providersByEnvironment.get(environment.environmentId) ??
          (environment.environmentId === primaryEnvironmentId ? providers : []),
      );
      const entries = serverConfig
        ? applyProviderInstanceSettings(derived, serverConfig.settings, null)
        : derived;
      return entries.map(
        (entry) => [`${environment.environmentId}:${entry.instanceId}`, entry] as const,
      );
    }),
  );
}

/**
 * The query thread rows match a pull request number against. A context, so typing re-renders
 * only the number, not every thread row.
 */
export const CommandPaletteThreadQueryContext = createContext("");

function PaletteThreadPullRequestNumber({ thread }: { thread: SidebarThreadSummary }) {
  return (
    <ThreadSearchPullRequestNumber
      thread={thread}
      query={use(CommandPaletteThreadQueryContext)}
      settled={thread.settledOverride === "settled"}
    />
  );
}

function useConnectedThreadSearch(query: string) {
  const { environments } = useEnvironments();
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const environmentIds: ReadonlyArray<EnvironmentId> = environments
    .filter((environment) => environment.connection.phase === "connected")
    .map((environment) => environment.environmentId);
  // The palette matches environment names when there are several; older rows must match the same.
  const environmentLabels =
    environments.length > 1
      ? Object.fromEntries(
          environmentIds.flatMap((environmentId) => {
            const label = projectEnvironmentLocationById.get(environmentId)?.label;
            return label === undefined || label === null ? [] : [[environmentId, label]];
          }),
        )
      : undefined;
  return useThreadSearch(
    environmentIds,
    query,
    environmentLabels === undefined ? { spotlight: true } : { environmentLabels, spotlight: true },
  );
}

type PaletteActiveThread = { readonly environmentId: EnvironmentId; readonly id: ThreadId };

/**
 * Every visible thread as a palette item. Its own hook, so the rows are cached on the
 * threads alone and keep their identity while the query changes.
 */
function useThreadActionItems(input: {
  readonly activeThread: PaletteActiveThread | null;
  readonly recentOnly: boolean;
  readonly runThread: (thread: SidebarThreadSummary) => Promise<void>;
}) {
  const { activeThread, runThread, recentOnly } = input;
  const messages = useMessages();
  const gt = useGT();
  const threads = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { environments } = useEnvironments();
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const providerEntryByEnvironmentAndInstanceId = useProviderEntryByEnvironmentAndInstanceId();
  const { projectByKey } = useProjectLookups();
  return buildThreadActionItems(
    {
      threads,
      delegatedUnderParent,
      recentOnly,
      ...(environments.length > 1
        ? {
            environmentLabelOf: (thread: (typeof threads)[number]) =>
              projectEnvironmentLocationById.get(thread.environmentId)?.label ?? null,
          }
        : {}),
      ...(activeThread ? { activeThread } : {}),
      projectByKey,
      icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
      renderLeadingContent: (thread) => <ThreadRowLeadingStatus thread={thread} />,
      renderTrailingContent: (thread) => (
        <>
          <PaletteThreadPullRequestNumber thread={thread} />
          <ThreadRowTrailingStatus thread={thread} />
        </>
      ),
      renderDescription: (thread, { projectTitle }) => {
        const modelInstanceId =
          thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
        const providerEntry =
          providerEntryByEnvironmentAndInstanceId.get(
            `${thread.environmentId}:${modelInstanceId}`,
          ) ?? null;
        return (
          <ThreadCommandSubtitle
            project={projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null}
            projectTitle={projectTitle ?? null}
            environmentLabel={
              projectEnvironmentLocationById.get(thread.environmentId)?.label ??
              gt("Remote", { $context: "machine location" })
            }
            branch={thread.branch}
            worktreePath={thread.worktreePath}
            isCurrent={
              thread.id === activeThread?.id && thread.environmentId === activeThread.environmentId
            }
            driverKind={providerEntry?.driverKind ?? null}
            providerDisplayName={
              thread.runtime?.providerName ?? providerEntry?.displayName ?? modelInstanceId
            }
            acpRegistryAgentId={providerEntry?.acpRegistryAgentId}
            acpRegistryIconUrl={providerEntry?.acpRegistryIconUrl}
          />
        );
      },
      runThread,
    },
    messages,
  );
}

/**
 * Every visible thread as a palette item, plus, for a non-empty
 * `threadSearchQuery`, the threads whose messages match, best first.
 */
export function useCommandPaletteThreadItems(input: {
  readonly activeThread: PaletteActiveThread | null;
  readonly threadSearchQuery: string;
  readonly recentOnly: boolean;
  readonly spotlightQuery: string;
}) {
  const { activeThread, threadSearchQuery, recentOnly, spotlightQuery } = input;
  const messages = useMessages();
  const navigate = useNavigate();
  const messageSearch = useConnectedThreadSearch(threadSearchQuery);
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  // Ranking is relative to when the palette opened, so rows do not reorder as time passes.
  const [now] = useState(() => Date.now());
  // Rows already shown keep their places when a slower environment answers.
  const [shownOrder, setShownOrder] = useState<ShownOrder | null>(null);
  // Reads the query when picked, so the rows need not be rebuilt on every keystroke.
  const runThread = useStableCallback(async (thread: SidebarThreadSummary) => {
    // A pick sends its open with the query, always, so the server records
    // it; the thread view then skips its own open. The open thread is no pick.
    const isOpen =
      activeThread?.environmentId === thread.environmentId && activeThread.id === thread.id;
    if (threadSearchQuery.trim().length > 0 && !threadSearchQuery.startsWith(">") && !isOpen) {
      claimThreadOpen(thread.environmentId, thread.id, Date.now());
    }
    if (
      threadSearchQuery.trim().length > 0 &&
      !threadSearchQuery.startsWith(">") &&
      thread.lastVisitedAt !== undefined &&
      !isOpen
    ) {
      void visitThread({
        environmentId: thread.environmentId,
        input: {
          threadId: thread.id,
          visitedAt: thread.updatedAt,
          opened: true,
          searchQuery: pickedQuery(threadSearchQuery),
        },
      });
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  });
  const threadItems = useThreadActionItems({ activeThread, runThread, recentOnly });
  const { environments } = useEnvironments();
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const { projectByKey } = useProjectLookups();

  const itemByValue = new Map(threadItems.map((item) => [item.value, item]));
  const itemForMatch = (match: EnvironmentThreadSearchMatch) =>
    itemByValue.get(`thread:${match.environmentId}:${match.threadId}`);
  const rankedMessageItems = rankMessageMatches(
    messageSearch.matches,
    (match) => itemForMatch(match)?.threadSearch,
    foldSearchQuery(threadSearchQuery),
    now,
    { withoutTitleMatches: true },
  ).flatMap((match) => {
    const item = itemForMatch(match);
    if (!item) return [];
    // The snippet replaces the project line, so a message row is as tall as a title row.
    const { description: _description, ...rest } = item;
    return [
      {
        ...rest,
        // When the matching message was written, not when the thread last moved.
        ...(match.messageCreatedAt
          ? { timestamp: formatRelativeTimeLabel(match.messageCreatedAt, undefined, messages) }
          : {}),
        threadContentMatch: {
          source: match.source,
          snippet: match.snippet,
          query: messageSearch.query,
        },
        // Opens the thread with find on the word at the matched message, so it is in view.
        run: async () => {
          await item.run();
          openThreadFindOnQuery(
            scopedThreadKey(scopeThreadRef(match.environmentId, match.threadId)),
            findForMessageMatch(match, messageSearch.query),
          );
        },
      },
    ];
  });

  const order = nextShownOrder(
    shownOrder,
    messageSearch.query,
    rankedMessageItems.map((item) => item.value),
    PALETTE_MESSAGE_LIMIT,
  );
  if (order !== shownOrder) setShownOrder(order);
  const messageItemByValue = new Map(rankedMessageItems.map((item) => [item.value, item]));
  const threadMessageItems = order.keys
    .slice(0, order.shown)
    .flatMap((value) => messageItemByValue.get(value) ?? []);
  const spotlightItems: CommandPaletteActionItem[] = messageSearch.matches.map((match) => {
    const local = itemForMatch(match);
    const target = scopeThreadRef(match.environmentId, match.threadId);
    const rawProjectTitle =
      projectByKey.get(`${match.environmentId}:${match.projectId}`)?.title ??
      local?.threadSearch?.projectTitle ??
      null;
    const projectTitle = rawProjectTitle?.trim()
      ? stardustDisplayText(rawProjectTitle.trim())
      : null;
    const environmentLabel =
      environments.length > 1
        ? (projectEnvironmentLocationById.get(match.environmentId)?.label ?? null)
        : null;
    const matchTitle = match.title ?? local?.title ?? match.threadId;
    const parsedMessageAt = match.messageCreatedAt
      ? Date.parse(match.messageCreatedAt)
      : Number.NaN;
    const threadSearch =
      local?.threadSearch !== undefined
        ? {
            ...local.threadSearch,
            ...(projectTitle ? { projectTitle } : {}),
            ...(environmentLabel ? { environmentLabel } : {}),
          }
        : projectTitle || environmentLabel
          ? {
              id: match.threadId,
              title: stardustDisplayText(
                typeof matchTitle === "string" ? matchTitle : match.threadId,
              ),
              projectTitle,
              environmentLabel,
              activityAt: Number.isFinite(parsedMessageAt) ? parsedMessageAt : null,
            }
          : undefined;
    const subtitle = [
      projectTitle,
      match.archivedAt ? uiText("Archived") : "",
      match.isSubagent ? uiText("Subtask") : "",
      match.matchedQuery && match.matchedQuery !== messageSearch.query
        ? uiText("Approximate match")
        : "",
    ]
      .filter(Boolean)
      .join(" \u00B7 ");
    return {
      kind: "action",
      value: `thread:${match.environmentId}:${match.threadId}`,
      title: matchTitle,
      searchTerms: [messageSearch.query, match.title ?? "", match.snippet],
      icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
      description: subtitle,
      ...(threadSearch ? { threadSearch } : {}),
      ...(match.archivedAt && match.messageId
        ? {
            titleTrailingContent: (
              <span className="shrink-0 text-xs text-muted-foreground">{uiText("Archived")}</span>
            ),
          }
        : {}),
      ...(match.score !== undefined ? { searchScore: match.score } : {}),
      ...(match.familyKey
        ? {
            searchFamilyKey: `${match.environmentId}:${match.familyKey}`,
            ...(match.familyTitle ? { searchFamilyTitle: match.familyTitle } : {}),
          }
        : {}),
      ...(match.isSubagent !== undefined ? { searchSubagent: match.isSubagent } : {}),
      searchRelatedItems: (match.familyThreads ?? []).map((member) => {
        const memberLocal = itemByValue.get(`thread:${match.environmentId}:${member.threadId}`);
        const memberProjectTitle = memberLocal?.threadSearch?.projectTitle ?? projectTitle;
        const memberUpdatedAt = Date.parse(member.updatedAt);
        const memberThreadSearch =
          memberLocal?.threadSearch !== undefined
            ? {
                ...memberLocal.threadSearch,
                ...(memberProjectTitle ? { projectTitle: memberProjectTitle } : {}),
                ...(environmentLabel ? { environmentLabel } : {}),
              }
            : memberProjectTitle || environmentLabel
              ? {
                  id: member.threadId,
                  title: stardustDisplayText(member.title),
                  projectTitle: memberProjectTitle,
                  environmentLabel,
                  activityAt: Number.isFinite(memberUpdatedAt) ? memberUpdatedAt : null,
                }
              : undefined;
        return {
          kind: "action",
          value: `thread:${match.environmentId}:${member.threadId}`,
          title: member.title,
          description: [memberProjectTitle, member.archivedAt ? uiText("Archived") : ""]
            .filter(Boolean)
            .join(" \u00B7 "),
          searchTerms: [member.title],
          searchRecency: memberUpdatedAt,
          ...(memberThreadSearch ? { threadSearch: memberThreadSearch } : {}),
          icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
          run: async () => {
            await navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(match.environmentId, member.threadId)),
            });
          },
        };
      }),
      ...(local?.timestamp ? { timestamp: local.timestamp } : {}),
      ...(match.messageId
        ? {
            threadContentMatch: {
              source: match.source,
              snippet: match.snippet,
              query: match.matchedQuery ?? messageSearch.query,
            },
          }
        : {}),
      run: async () => {
        if (match.messageId)
          requestSpotlightMatch({
            thread: target,
            query: match.matchedQuery ?? messageSearch.query,
            messageId: match.messageId,
          });
        await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
      },
    };
  });
  const serverItemIds = new Set(spotlightItems.map((item) => item.value));
  const tokens = normalizeSearchText(spotlightQuery).split(" ").filter(Boolean);
  const threadItemsForSearch = [
    ...spotlightItems,
    ...threadItems.filter(
      (item) =>
        !serverItemIds.has(item.value) &&
        tokens.every((token) =>
          normalizeSearchText(item.searchTitle ?? item.threadSearch?.title ?? "").includes(token),
        ),
    ),
  ];
  return {
    threadItems,
    threadMessageItems,
    now,
    threadItemsForSearch,
    isSearchPending: messageSearch.isPending,
    isSearchFailed: messageSearch.failed,
  };
}
