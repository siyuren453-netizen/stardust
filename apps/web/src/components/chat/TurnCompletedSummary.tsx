import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { buildThreadSubagentRows } from "@t3tools/client-runtime/state/thread-subagent-rows";
import type {
  EnvironmentId,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useThreadRelationshipShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import type { TurnDiffSummary } from "../../types";
import { formatDirectionADuration, summarizeTurnDiffStats } from "./DirectionAContextInspector";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const MAX_VISIBLE_FILES = 6;

export function TurnCompletedSummary({
  environmentId,
  threadId,
  mainProvider,
  subagents,
  runs,
  turnItems,
  turnDiffSummaries,
  latestRunElapsedMs,
  onOpenChanges,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly mainProvider: ServerProvider | null;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>;
  readonly turnItems?: ThreadStructure["turnItems"] | undefined;
  readonly turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  readonly latestRunElapsedMs: number | null;
  readonly onOpenChanges?: (() => void) | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const resolveMessages = useMessages();
  const parentRef = scopeThreadRef(environmentId, threadId);
  const envProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const providersByEnvironment = useEnvironmentProviders();
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const relationshipShells = useThreadRelationshipShells(parentRef);

  const diffStats = summarizeTurnDiffStats(turnDiffSummaries);
  const subagentRows = buildThreadSubagentRows({
    threadId,
    subagents,
    runs,
    turnItems,
    childShells: relationshipShells,
    providers: envProviders,
    providersByEnvironment,
    serverSettings,
    runIsLive: false,
    canOperateThread: false,
    canOperateWorkflow: false,
    scope: "inline",
    resolveMessages,
  });

  const groupedHelpers = new Map<
    string,
    {
      readonly providerDisplayName: string;
      readonly driver: (typeof subagentRows)[number]["driver"];
      readonly accentColor: (typeof subagentRows)[number]["accentColor"];
      readonly acpRegistryAgentId: (typeof subagentRows)[number]["acpRegistryAgentId"];
      readonly providerIconUrl: (typeof subagentRows)[number]["providerIconUrl"];
      count: number;
    }
  >();
  for (const row of subagentRows) {
    const key = row.providerDisplayName;
    const existing = groupedHelpers.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      groupedHelpers.set(key, {
        providerDisplayName: row.providerDisplayName,
        driver: row.driver,
        accentColor: row.accentColor,
        acpRegistryAgentId: row.acpRegistryAgentId,
        providerIconUrl: row.providerIconUrl,
        count: 1,
      });
    }
  }

  const durationText = formatDirectionADuration(latestRunElapsedMs, locale);
  const hasChanges = diffStats.files > 0 && diffStats.latest !== null;
  const hasCollab =
    mainProvider !== null && (groupedHelpers.size > 0 || durationText !== null || hasChanges);

  if (!hasChanges && !hasCollab) return null;

  const visibleFiles = diffStats.latest?.files.slice(0, MAX_VISIBLE_FILES) ?? [];
  const hiddenFileCount = Math.max(0, diffStats.files - visibleFiles.length);

  return (
    <div className="chat-content-lane mt-3 flex flex-col gap-2.5" data-a-completed-summary="">
      {hasChanges ? (
        <section className="a-changes-card" aria-label={gt("What changed this turn")}>
          <div className="a-changes-card-head">
            <div className="flex min-w-0 items-center gap-2">
              <strong className="text-stardust-body font-semibold text-foreground">
                {gt("What changed this turn")}
              </strong>
              <span className="text-xs text-muted-foreground tabular-nums">
                {gt("{count} files", { count: diffStats.files })}
              </span>
              {diffStats.additions > 0 ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  +{diffStats.additions}
                </span>
              ) : null}
              {diffStats.deletions > 0 ? (
                <span className="text-xs text-destructive tabular-nums">
                  −{diffStats.deletions}
                </span>
              ) : null}
            </div>
            {onOpenChanges ? (
              <button
                type="button"
                className="cursor-pointer text-xs font-medium text-primary hover:underline"
                onClick={onOpenChanges}
              >
                {gt("View details")}
              </button>
            ) : null}
          </div>
          <div className="a-changes-file-list">
            {visibleFiles.map((file) => (
              <button
                key={file.path}
                type="button"
                disabled={!onOpenChanges}
                onClick={onOpenChanges}
                className="a-changes-file-row"
              >
                <span className="min-w-0 truncate font-mono text-xs text-foreground">
                  {file.path}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums">
                  {file.additions !== undefined && file.additions > 0 ? (
                    <span className="text-muted-foreground">+{file.additions}</span>
                  ) : null}
                  {file.deletions !== undefined && file.deletions > 0 ? (
                    <span className="text-destructive">−{file.deletions}</span>
                  ) : null}
                </span>
              </button>
            ))}
            {hiddenFileCount > 0 ? (
              <div className="px-3 py-1.5 text-xs text-muted-foreground">
                {gt("+{count} more files", { count: hiddenFileCount })}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {hasCollab && mainProvider ? (
        <div className="a-collab-bar" data-a-collab-bar="">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
              <ProviderInstanceIcon
                driverKind={mainProvider.driver}
                displayName={mainProvider.displayName ?? mainProvider.driver}
                accentColor={mainProvider.accentColor}
                acpRegistryIconUrl={mainProvider.iconUrl}
                showBadge={false}
                size="compact"
                iconClassName="size-3.5"
              />
              <span>
                {gt("{agent} led", { agent: mainProvider.displayName ?? mainProvider.driver })}
              </span>
            </span>
            {[...groupedHelpers.values()].map((helper) => (
              <span
                key={helper.providerDisplayName}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <ProviderInstanceIcon
                  driverKind={helper.driver}
                  displayName={helper.providerDisplayName}
                  accentColor={helper.accentColor}
                  acpRegistryAgentId={helper.acpRegistryAgentId}
                  acpRegistryIconUrl={helper.providerIconUrl}
                  showBadge={false}
                  size="compact"
                  iconClassName="size-3.5"
                />
                <span>
                  {gt("{agent} assisted on {count}", {
                    agent: helper.providerDisplayName,
                    count: helper.count,
                  })}
                </span>
              </span>
            ))}
          </div>
          {durationText ? (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {durationText}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
