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
import { CheckIcon, ChevronRightIcon, CopyIcon, MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useThreadRelationshipShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import type { TurnDiffSummary } from "../../types";
import { formatDirectionADuration, summarizeTurnDiffStats } from "./DirectionAContextInspector";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";

const MAX_VISIBLE_FILES = 6;

function computeCommonDirectory(paths: ReadonlyArray<string>): string | null {
  if (paths.length === 0) return null;
  const dirPartsList = paths.map((filePath) => {
    const normalized = filePath.replace(/\\/g, "/");
    const lastSlash = normalized.lastIndexOf("/");
    return lastSlash > 0 ? normalized.slice(0, lastSlash).split("/") : [];
  });
  const first = dirPartsList[0];
  if (!first || first.length === 0) return null;
  const common: string[] = [];
  for (let i = 0; i < first.length; i += 1) {
    const segment = first[i];
    if (segment && dirPartsList.every((parts) => parts[i] === segment)) {
      common.push(segment);
    } else {
      break;
    }
  }
  return common.length > 0 ? common.join("/") : null;
}

function relativeFileLabel(filePath: string, commonDir: string | null): string {
  const normalized = filePath.replace(/\\/g, "/");
  if (commonDir && normalized.startsWith(`${commonDir}/`)) {
    return normalized.slice(commonDir.length + 1);
  }
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
}

export function TurnCompletedSummary({
  environmentId,
  threadId,
  mainProvider,
  subagents,
  runs,
  turnItems,
  turnDiffSummaries,
  latestRunElapsedMs,
  latestAssistantText,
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
  readonly latestAssistantText?: string | null | undefined;
  readonly onOpenChanges?: (() => void) | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const resolveMessages = useMessages();
  const [copied, setCopied] = useState(false);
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
  const commonDir = computeCommonDirectory(visibleFiles.map((file) => file.path));
  const mainProviderName = mainProvider?.displayName ?? mainProvider?.driver ?? "Agent";

  const handleCopyReply = () => {
    if (!latestAssistantText) return;
    void navigator.clipboard?.writeText(latestAssistantText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="chat-content-lane mt-3 flex flex-col gap-3" data-a-completed-summary="">
      {hasChanges ? (
        <section className="a-changes-card" aria-label={gt("What changed this turn")}>
          <div className="a-changes-card-head">
            <span className="a-changes-card-title">{gt("What changed this turn")}</span>
            {onOpenChanges ? (
              <button
                type="button"
                className="a-changes-detail-btn"
                onClick={onOpenChanges}
                aria-label={gt("View details")}
              >
                <span>{gt("View details")}</span>
                <ChevronRightIcon aria-hidden="true" className="size-3" />
              </button>
            ) : null}
          </div>

          <div className="a-changes-groups">
            <div className="a-changes-group">
              <div className="a-changes-group-head">
                <span className="a-changes-group-who">
                  {mainProvider ? (
                    <ProviderInstanceIcon
                      driverKind={mainProvider.driver}
                      displayName={mainProviderName}
                      accentColor={mainProvider.accentColor}
                      acpRegistryIconUrl={mainProvider.iconUrl}
                      showBadge={false}
                      size="compact"
                      iconClassName="size-3.5"
                    />
                  ) : null}
                  <span>{gt("{agent} changes", { agent: mainProviderName })}</span>
                  {commonDir ? (
                    <span className="a-changes-group-dir truncate font-mono">· {commonDir}</span>
                  ) : null}
                </span>
                <span className="a-diff-counts font-mono tabular-nums">
                  {diffStats.additions > 0 ? (
                    <span className="a-diff-add">+{diffStats.additions}</span>
                  ) : null}
                  {diffStats.deletions > 0 ? (
                    <span className="a-diff-del">−{diffStats.deletions}</span>
                  ) : null}
                </span>
              </div>

              {visibleFiles.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  disabled={!onOpenChanges}
                  onClick={onOpenChanges}
                  className="a-changes-file-row"
                  aria-label={file.path}
                >
                  <span className="min-w-0 truncate font-mono">
                    {relativeFileLabel(file.path, commonDir)}
                  </span>
                  <span className="a-diff-counts shrink-0 font-mono tabular-nums">
                    {file.additions !== undefined && file.additions > 0 ? (
                      <span className="a-diff-add">+{file.additions}</span>
                    ) : null}
                    {file.deletions !== undefined && file.deletions > 0 ? (
                      <span className="a-diff-del">−{file.deletions}</span>
                    ) : null}
                  </span>
                </button>
              ))}
              {hiddenFileCount > 0 ? (
                <div className="px-2 pt-1 text-xs text-muted-foreground">
                  {gt("+{count} more files", { count: hiddenFileCount })}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {hasCollab && mainProvider ? (
        <div className="a-division-bar" data-a-collab-bar="">
          <span className="a-division-summary tabular-nums">
            <ProviderInstanceIcon
              driverKind={mainProvider.driver}
              displayName={mainProviderName}
              accentColor={mainProvider.accentColor}
              acpRegistryIconUrl={mainProvider.iconUrl}
              showBadge={false}
              size="compact"
              iconClassName="size-3.5"
            />
            <span>{gt("{agent} led", { agent: mainProviderName })}</span>
            {[...groupedHelpers.values()].map((helper) => (
              <span
                key={helper.providerDisplayName}
                className="inline-flex items-center gap-1 text-muted-foreground"
              >
                <span className="a-division-sep" aria-hidden="true">
                  ·
                </span>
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
            {durationText ? (
              <>
                <span className="a-division-sep" aria-hidden="true">
                  ·
                </span>
                <span>{durationText}</span>
              </>
            ) : null}
          </span>

          <div className="a-division-actions">
            {latestAssistantText ? (
              <button
                type="button"
                className="a-icon-btn"
                onClick={handleCopyReply}
                aria-label={copied ? gt("Copied") : gt("Copy reply")}
              >
                {copied ? (
                  <CheckIcon aria-hidden="true" className="size-3.5" />
                ) : (
                  <CopyIcon aria-hidden="true" className="size-3.5" />
                )}
              </button>
            ) : null}
            {onOpenChanges ? (
              <Menu>
                <MenuTrigger
                  render={
                    <button type="button" className="a-icon-btn" aria-label={gt("More actions")} />
                  }
                >
                  <MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
                </MenuTrigger>
                <MenuPopup align="end" side="top">
                  <MenuItem onClick={onOpenChanges}>{gt("View details")}</MenuItem>
                  {latestAssistantText ? (
                    <MenuItem onClick={handleCopyReply}>{gt("Copy reply")}</MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
