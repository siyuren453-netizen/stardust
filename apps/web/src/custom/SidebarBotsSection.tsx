import * as Schema from "effect/Schema";
import { lazy, Suspense, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon, MessagesSquareIcon, PlusIcon } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useVisibleThreadShells } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useEnvironment } from "../state/environments";
import { displayThreadTitle } from "../i18n";
import { AssistantAvatar } from "./AssistantAvatar";
import {
  assistantThreadKey,
  summarizeAssistantHubStatus,
  type AssistantGroupStatusSummary,
} from "./assistantHub.logic";
import { botThreadParams, useNewBotConversation } from "./botConversations";
import { useBotAvatarUrl, useBotHomes } from "./botHomeClient";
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
  summary,
  tasks,
  bot,
  expanded,
  onExpand,
}: {
  group: ReturnType<typeof summarizeAssistantHubStatus<EnvironmentThreadShell>>["groups"][number];
  summary: AssistantGroupStatusSummary | undefined;
  tasks: readonly EnvironmentThreadShell[];
  bot: BotHomeSummary | undefined;
  expanded: boolean;
  onExpand: () => void;
}) {
  const t = useAssistantText();
  const { assistant, history } = group;
  const operate = useEnvironmentScope(assistant.environmentId, AuthOrchestrationOperateScope);
  const { openNew, creating } = useNewBotConversation(assistant, operate);
  const avatarUrl = useBotAvatarUrl(assistant.environmentId, bot);
  useOpenThreadFamily(
    expanded ? scopeThreadRef(assistant.environmentId, assistant.id) : null,
    expanded,
  );
  const needsYou = (summary?.waitingCount ?? 0) + (bot?.needsYouCount ?? 0);
  const mood = summary?.mood ?? "idle";
  return (
    <li className="min-w-0">
      <div className="flex min-w-0 items-center">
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
          params={botThreadParams(history[0] ?? assistant)}
          activeProps={{ className: "bg-accent" }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-accent"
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
          <span className="flex-1 truncate">{assistant.title}</span>
          {needsYou > 0 && (
            <span
              aria-label={t("{count} need you", { count: String(needsYou) })}
              className="shrink-0 rounded-full bg-warning/15 px-1.5 text-xs text-foreground"
            >
              {needsYou}
            </span>
          )}
        </Link>
      </div>
      {expanded && (
        <div className="ml-5 grid gap-0.5 border-l border-border pl-2">
          {history.map((thread) => (
            <SidebarBotThread key={thread.id} thread={thread} />
          ))}
          {tasks.length > 0 && (
            <span className="px-2 pt-1 text-xs text-muted-foreground">{t("Delegated tasks")}</span>
          )}
          {tasks.map((thread) => (
            <SidebarBotThread key={assistantThreadKey(thread)} thread={thread} />
          ))}
          {operate && (
            <div>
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

function SidebarBotThread({ thread }: { thread: EnvironmentThreadShell }) {
  return (
    <Link
      to="/$environmentId/$threadId"
      params={botThreadParams(thread)}
      activeProps={{ className: "bg-accent" }}
      className="truncate rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent"
    >
      {displayThreadTitle(thread.title)}
    </Link>
  );
}

function SidebarBotsHost({
  environmentId,
  threads,
  expanded,
  onExpand,
}: {
  environmentId: EnvironmentId;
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
  const canCreate =
    canOperate && machine?.serverConfig?.environment.capabilities.assistants === true;
  return (
    <section aria-label={t("Bots")} className="mb-2 min-w-0">
      <div className="flex h-7 items-center justify-between gap-1 px-1">
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
          {t("Bots")}
        </Button>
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
      {expanded && (
        <ul className="grid gap-0.5">
          {hosts.map((id) => (
            <SidebarBotsHost
              key={id}
              environmentId={id}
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
                className="flex items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent"
              >
                <MessagesSquareIcon className="size-3.5 shrink-0" />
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
