import { resolveEnvironmentMachineName } from "@t3tools/client-runtime/connection";
import * as Schema from "effect/Schema";
import { lazy, Suspense, useState, type MouseEvent } from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { contextMenuSourceOf } from "../contextMenuSource";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { readLocalApi } from "../localApi";
import { useVisibleThreadShells } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useEnvironment, useEnvironments } from "../state/environments";
import { displayThreadTitle } from "../i18n";
import { AssistantAvatar } from "./AssistantAvatar";
import {
  assistantThreadKey,
  summarizeAssistantHubStatus,
  type AssistantGroupStatusSummary,
} from "./assistantHub.logic";
import {
  botThreadParams,
  useDeleteBot,
  useDeleteBotConversation,
  useNewBotConversation,
} from "./botConversations";
import { useBotAvatarUrl, useBotHomes } from "./botHomeClient";
import { BotRunHistory } from "./BotRunHistory";
import { useAssistantText } from "./i18n/assistantText";
import { useGroupChatRoomsState } from "./orchestratorRooms";

const BotTemplatesDialog = lazy(() =>
  import("./BotTemplatesDialog").then(({ BotTemplatesDialog }) => ({
    default: BotTemplatesDialog,
  })),
);
const BotImportDialog = lazy(() =>
  import("./BotImportDialog").then(({ BotImportDialog }) => ({ default: BotImportDialog })),
);

function SidebarBot({
  group,
  machineName,
  summary,
  tasks,
  bot,
  expanded,
  onExpand,
}: {
  group: ReturnType<typeof summarizeAssistantHubStatus<EnvironmentThreadShell>>["groups"][number];
  machineName: string | null;
  summary: AssistantGroupStatusSummary | undefined;
  tasks: readonly EnvironmentThreadShell[];
  bot: BotHomeSummary | undefined;
  expanded: boolean;
  onExpand: () => void;
}) {
  const t = useAssistantText();
  const navigate = useNavigate();
  const { assistant, history } = group;
  const operate = useEnvironmentScope(assistant.environmentId, AuthOrchestrationOperateScope);
  const { openNew, creating } = useNewBotConversation(assistant, operate);
  const { deletingId: deletingConversationId, deleteConversation } = useDeleteBotConversation();
  const { deletingId: deletingBotId, deleteBot } = useDeleteBot();
  const avatarUrl = useBotAvatarUrl(assistant.environmentId, bot);
  useOpenThreadFamily(
    expanded ? scopeThreadRef(assistant.environmentId, assistant.id) : null,
    expanded,
  );
  const needsYou = (summary?.waitingCount ?? 0) + (bot?.needsYouCount ?? 0);
  const mood = summary?.mood ?? "idle";
  const openSettings = () =>
    void navigate({
      to: "/bots/$assistantId/settings",
      params: { assistantId: assistant.id },
      search: { host: assistant.environmentId },
    });
  const handleDeleteBot = () =>
    void deleteBot(assistant, {
      history,
      botHomeId: bot?.id,
    });
  const handleBotContextMenu = (event: MouseEvent) => {
    if (!operate) return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    void api.contextMenu
      .show(
        [
          { id: "new-chat", label: t("New chat"), icon: "plus" },
          { id: "settings", label: t("Edit settings"), icon: "pencil" },
          {
            id: "delete-bot",
            label: t("Delete assistant"),
            icon: "trash",
            destructive: true,
            separatorBefore: true,
          },
        ],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then((action) => {
        if (action === "new-chat") void openNew();
        else if (action === "settings") openSettings();
        else if (action === "delete-bot") handleDeleteBot();
      });
  };
  return (
    <li className="min-w-0">
      <div
        className="group/bot-row flex min-w-0 items-center gap-0.5"
        onContextMenu={handleBotContextMenu}
      >
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          onClick={onExpand}
          aria-label={t("Conversations for {name}", { name: assistant.title })}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </Button>
        <Link
          to="/$environmentId/$threadId"
          draggable={false}
          params={botThreadParams(history[0] ?? assistant)}
          activeProps={{
            className: "bg-(--shell-selected-row) text-foreground font-medium",
          }}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-stardust-body text-foreground transition-colors hover:bg-sidebar-row-hover aria-[current=page]:hover:bg-(--shell-selected-row)"
        >
          <AssistantAvatar
            size="sm"
            seed={assistant.id}
            preset={assistant.assistantProfile?.avatarPreset ?? assistant.assistantProfile?.preset}
            botAvatar={bot?.avatar}
            avatarUrl={avatarUrl}
            mood={mood}
            {...(mood === "working"
              ? { statusRing: "running" as const }
              : mood === "waiting"
                ? { statusRing: "waiting" as const }
                : {})}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{assistant.title}</span>
            {machineName ? (
              <span className="block wrap-anywhere text-xs text-muted-foreground">
                {" "}
                {machineName}
              </span>
            ) : null}
          </span>
          {needsYou > 0 && (
            <span
              aria-label={t("{count} need you", { count: String(needsYou) })}
              className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning/20 px-1 text-2xs font-semibold tabular-nums text-warning-foreground"
            >
              {needsYou}
            </span>
          )}
        </Link>
        {operate && (
          <span className="shrink-0 opacity-0 transition-opacity group-hover/bot-row:opacity-100 group-focus-within/bot-row:opacity-100 has-[[data-popup-open]]:opacity-100 max-sm:opacity-75">
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={`${t("More actions")} · ${assistant.title}`}
                    disabled={deletingBotId === assistant.id}
                  />
                }
              >
                <MoreHorizontalIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem disabled={creating} onClick={() => void openNew()}>
                  <PlusIcon />
                  {t("New chat")}
                </MenuItem>
                <MenuItem onClick={openSettings}>
                  <PencilIcon />
                  {t("Edit settings")}
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  disabled={deletingBotId === assistant.id}
                  onClick={handleDeleteBot}
                >
                  <Trash2Icon />
                  {t("Delete assistant")}
                </MenuItem>
              </MenuPopup>
            </Menu>
          </span>
        )}
      </div>
      {expanded && (
        <div className="ms-4 mt-0.5 grid gap-0.5 border-s border-border/60 ps-2">
          {history.map((thread) => {
            const isRoot = thread.id === assistant.id;
            return (
              <SidebarBotThread
                key={thread.id}
                thread={thread}
                isRoot={isRoot}
                canOperate={operate}
                deleting={deletingConversationId === thread.id || deletingBotId === assistant.id}
                onDelete={
                  isRoot ? undefined : () => void deleteConversation(thread, { assistant, history })
                }
                onDeleteBot={handleDeleteBot}
              />
            );
          })}
          <BotRunHistory
            environmentId={assistant.environmentId}
            botId={bot?.id}
            workers={tasks}
            compact
          />
          {tasks
            .filter((thread) => thread.environmentId !== assistant.environmentId)
            .map((thread) => (
              <SidebarBotThread
                key={assistantThreadKey(thread)}
                thread={thread}
                canOperate={operate}
                deleting={deletingConversationId === thread.id}
                onDelete={() => void deleteConversation(thread)}
              />
            ))}
          {operate && (
            <div className="pt-0.5">
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => void openNew()}
                disabled={creating}
              >
                <PlusIcon />
                {t("New chat")}
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function SidebarBotThread({
  thread,
  isRoot = false,
  canOperate = false,
  deleting = false,
  onDelete,
  onDeleteBot,
}: {
  thread: EnvironmentThreadShell;
  isRoot?: boolean | undefined;
  canOperate?: boolean | undefined;
  deleting?: boolean | undefined;
  onDelete?: (() => void) | undefined;
  onDeleteBot?: (() => void) | undefined;
}) {
  const t = useAssistantText();
  const title = displayThreadTitle(thread.title);
  const canDeleteThread = canOperate && !isRoot && onDelete !== undefined;
  const handleContextMenu = (event: MouseEvent) => {
    if (!canOperate) return;
    const api = readLocalApi();
    if (!api) return;
    if (canDeleteThread) {
      event.preventDefault();
      void api.contextMenu
        .show(
          [{ id: "delete", label: t("Delete conversation"), icon: "trash", destructive: true }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "delete") onDelete();
        });
    } else if (isRoot && onDeleteBot) {
      event.preventDefault();
      void api.contextMenu
        .show(
          [{ id: "delete-bot", label: t("Delete assistant"), icon: "trash", destructive: true }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "delete-bot") onDeleteBot();
        });
    }
  };
  return (
    <div
      className="group/bot-thread flex min-w-0 items-center gap-0.5"
      onContextMenu={handleContextMenu}
    >
      <Link
        to="/$environmentId/$threadId"
        draggable={false}
        params={botThreadParams(thread)}
        activeProps={{ className: "bg-(--shell-selected-row) text-foreground font-medium" }}
        className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-foreground aria-[current=page]:hover:bg-(--shell-selected-row)"
      >
        {title}
      </Link>
      {canDeleteThread && (
        <span className="shrink-0 opacity-0 transition-opacity group-hover/bot-thread:opacity-100 group-focus-within/bot-thread:opacity-100 max-sm:opacity-75">
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            aria-label={`${t("Delete conversation")} · ${title}`}
            disabled={deleting}
            onClick={onDelete}
          >
            <Trash2Icon />
          </Button>
        </span>
      )}
    </div>
  );
}

function SidebarBotsHost({
  environmentId,
  machineName,
  threads,
  expanded,
  onExpand,
}: {
  environmentId: EnvironmentId;
  machineName: string | null;
  threads: readonly EnvironmentThreadShell[];
  expanded: ReadonlySet<string>;
  onExpand: (key: string) => void;
}) {
  const bots = useBotHomes(environmentId)?.data;
  const status = summarizeAssistantHubStatus({ threads, environmentId });
  return status.groups.map((group) => {
    const key = assistantThreadKey(group.assistant);
    return (
      <SidebarBot
        key={key}
        group={group}
        machineName={machineName}
        summary={status.byAssistantKey.get(key)}
        tasks={status.tasksByAssistantKey.get(key) ?? []}
        bot={bots?.find((bot) => bot.threadId === group.assistant.id)}
        expanded={expanded.has(key)}
        onExpand={() => onExpand(key)}
      />
    );
  });
}

export function SidebarBotsSection({ environmentId }: { environmentId: EnvironmentId | null }) {
  const t = useAssistantText();
  const navigate = useNavigate();
  const threads = useVisibleThreadShells();
  const hosts = Array.from(
    new Set(
      threads
        .filter(({ assistantProfile }) => assistantProfile)
        .map(({ environmentId }) => environmentId),
    ),
  );
  const [expanded, setExpanded] = useLocalStorage("sidebar-bots-expanded", true, Schema.Boolean);
  const [botsOpen, setBotsOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [dialog, setDialog] = useState<"templates" | "import" | null>(null);
  const { rooms } = useGroupChatRoomsState();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const machine = useEnvironment(environmentId);
  const { environments } = useEnvironments();
  const showMachineNames = environments.length > 1 || hosts.length > 1;
  const machineNameById = showMachineNames
    ? new Map(
        environments.map((entry) => [entry.environmentId, resolveEnvironmentMachineName(entry)]),
      )
    : null;
  const canCreate =
    canOperate && machine?.serverConfig?.environment.capabilities.assistants === true;
  return (
    <section aria-label={t("Bots")} className="mb-1 min-w-0">
      <div className="group/cap mb-1 flex items-center justify-between pl-1.5 pr-1">
        <button
          type="button"
          aria-expanded={expanded}
          data-sidebar-cap=""
          onClick={() => setExpanded(!expanded)}
          className="inline-flex cursor-pointer items-center gap-1 rounded px-0.5 py-0.5 text-2xs font-medium tracking-wider text-sidebar-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3 shrink-0 opacity-70" aria-hidden />
          ) : (
            <ChevronRightIcon className="size-3 shrink-0 opacity-70" aria-hidden />
          )}
          <span>{t("Bots")}</span>
        </button>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost-muted" aria-label={t("Add Bot")} />}
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem
              disabled={!canCreate}
              onClick={() => {
                if (environmentId)
                  void navigate({ to: "/bots", search: { host: environmentId, create: true } });
              }}
            >
              {t("Create a Bot")}
            </MenuItem>
            <MenuItem disabled={!canCreate} onClick={() => setDialog("templates")}>
              {t("24 Bot templates")}
            </MenuItem>
            <MenuItem disabled={!canCreate} onClick={() => setDialog("import")}>
              {t("Import from another app")}
            </MenuItem>
            <MenuItem onClick={() => void navigate({ to: "/rooms" })}>
              {t("New Bot group chat")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {expanded && (hosts.length > 0 || rooms.length > 0) && (
        <ul className="grid gap-0.5">
          {hosts.map((id) => (
            <SidebarBotsHost
              key={id}
              environmentId={id}
              machineName={machineNameById ? (machineNameById.get(id) ?? id) : null}
              threads={threads}
              expanded={botsOpen}
              onExpand={(key) => {
                const next = new Set(botsOpen);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                setBotsOpen(next);
              }}
            />
          ))}
          {rooms.map((room) => (
            <li key={room.id}>
              <Link
                to="/rooms"
                draggable={false}
                className="flex h-7 items-center gap-2 rounded-md px-2 text-xs text-sidebar-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <MessagesSquareIcon className="size-3.5 shrink-0 opacity-75" aria-hidden />
                <span className="truncate">{room.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {environmentId && dialog === "templates" && (
        <Suspense fallback={null}>
          <BotTemplatesDialog environmentId={environmentId} onClose={() => setDialog(null)} />
        </Suspense>
      )}
      {environmentId && dialog === "import" && (
        <Suspense fallback={null}>
          <BotImportDialog environmentId={environmentId} onClose={() => setDialog(null)} />
        </Suspense>
      )}
    </section>
  );
}
