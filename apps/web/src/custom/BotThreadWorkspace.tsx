import { lazy, Suspense, useState, type ReactNode } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { cn } from "../lib/utils";
import { useThreadShell, useThreadShells } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { displayThreadTitle } from "../i18n";
import { AssistantAvatar } from "./AssistantAvatar";
import { assistantThreadKey, summarizeAssistantHubStatus } from "./assistantHub.logic";
import {
  botThreadParams,
  useDeleteBot,
  useDeleteBotConversation,
  useNewBotConversation,
} from "./botConversations";
import { useBotAvatarUrl, useBotHomeByThread } from "./botHomeClient";
import { BotThreadHeaderContext } from "./botThreadHeaderContext";
import { useAssistantText } from "./i18n/assistantText";

const BotHomePanel = lazy(() =>
  import("./BotHomePanel").then(({ BotHomePanel }) => ({ default: BotHomePanel })),
);

export function BotThreadWorkspace({
  active,
  hidden,
  children,
}: {
  active: EnvironmentThreadShell | null;
  hidden: boolean;
  children: ReactNode;
}) {
  const t = useAssistantText();
  const rootRef = active?.assistantConversationOf
    ? scopeThreadRef(active.environmentId, active.assistantConversationOf)
    : null;
  const root = useThreadShell(rootRef);
  const assistant = rootRef === null ? active : root;
  const environmentId = assistant?.environmentId ?? null;
  const key = assistant ? assistantThreadKey(assistant) : null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [panel, setPanel] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<string | null>(null);
  const linkOpen = useLocation({ select: ({ hash }) => hash === "bot-home" });
  const navigate = useNavigate();
  const showPanel = !hidden && key !== null && (panel === key || linkOpen);
  const closePanel = () => {
    setPanel(null);
    if (active && linkOpen)
      void navigate({
        to: "/$environmentId/$threadId",
        params: botThreadParams(active),
        hash: "",
        replace: true,
      });
  };
  const query = useBotHomeByThread(environmentId, hidden ? null : (assistant?.id ?? null));
  const bot = query?.data;
  const avatarUrl = useBotAvatarUrl(environmentId, hidden ? null : bot);
  const { openNew, creating } = useNewBotConversation(assistant, canOperate);
  const { deletingId: deletingConversationId, deleteConversation } = useDeleteBotConversation();
  const { deletingId: deletingBotId, deleteBot } = useDeleteBot();
  const loadFamily = !hidden && (showPanel || (key !== null && historyOpen === key));
  const familyRoot =
    loadFamily && assistant
      ? scopeThreadRef(assistant.environmentId, assistant.id)
      : !hidden && !assistant
        ? rootRef
        : null;
  useOpenThreadFamily(familyRoot, familyRoot !== null);
  const threads = useThreadShells(loadFamily);
  const summary = summarizeAssistantHubStatus({ threads, environmentId });
  const history =
    summary.groups.find((group) => group.assistant.id === assistant?.id)?.history ??
    (assistant ? [assistant] : []);
  const workers = (key === null ? undefined : summary.tasksByAssistantKey.get(key)) ?? [];
  const headerSlot =
    !hidden && active && assistant
      ? {
          title: (
            <div className="flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]">
              <AssistantAvatar
                size="sm"
                seed={assistant.id}
                preset={
                  assistant.assistantProfile?.avatarPreset ?? assistant.assistantProfile?.preset
                }
                botAvatar={bot?.avatar}
                avatarUrl={avatarUrl}
              />
              <span className="truncate text-sm font-semibold text-foreground">
                {assistant.title}
              </span>
              {history.length > 1 || active.id !== assistant.id ? (
                <Popover
                  open={historyOpen === key}
                  onOpenChange={(open) => setHistoryOpen(open ? key : null)}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={t("Conversation history")}
                      />
                    }
                  >
                    <ChevronDownIcon />
                  </PopoverTrigger>
                  <PopoverPopup align="start" width="sm" padding="compact">
                    <div className="max-h-64 space-y-0.5 overflow-y-auto">
                      {history.map((thread) => {
                        const isCurrent = thread.id === active.id;
                        const isRoot = thread.id === assistant.id;
                        const label = isRoot
                          ? t("First conversation")
                          : displayThreadTitle(thread.title);
                        return (
                          <div
                            key={thread.id}
                            className={cn(
                              "flex items-center gap-1 rounded-md transition-colors",
                              isCurrent ? "bg-accent text-foreground" : "hover:bg-accent/70",
                            )}
                          >
                            <Link
                              to="/$environmentId/$threadId"
                              params={botThreadParams(thread)}
                              aria-current={isCurrent ? "page" : undefined}
                              onClick={() => setHistoryOpen(null)}
                              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-xs"
                            >
                              <span className="min-w-0 flex-1 truncate">{label}</span>
                              {isCurrent ? (
                                <CheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                              ) : null}
                            </Link>
                            {canOperate && !isRoot ? (
                              <Button
                                type="button"
                                size="icon-micro"
                                variant="ghost-muted"
                                aria-label={`${t("Delete conversation")} · ${label}`}
                                disabled={deletingConversationId === thread.id}
                                onClick={() =>
                                  void deleteConversation(thread, {
                                    assistant,
                                    history,
                                    onDeleted: () => setHistoryOpen(null),
                                  })
                                }
                              >
                                <Trash2Icon />
                              </Button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </PopoverPopup>
                </Popover>
              ) : null}
            </div>
          ),
          actions: (
            <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                disabled={!canOperate || creating}
                onClick={() => void openNew()}
              >
                <PlusIcon />
                <span className="max-sm:sr-only">{t("New chat")}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={showPanel ? "secondary" : "ghost-muted"}
                aria-expanded={showPanel}
                onClick={() => {
                  if (showPanel) closePanel();
                  else setPanel(key);
                }}
              >
                <PanelRightIcon />
                <span>{t("Bot Home")}</span>
              </Button>
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={t("More actions")}
                    />
                  }
                >
                  <MoreHorizontalIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem
                    onClick={() =>
                      void navigate({
                        to: "/bots/$assistantId/settings",
                        params: { assistantId: assistant.id },
                        search: { host: assistant.environmentId },
                      })
                    }
                  >
                    <PencilIcon />
                    {t("Edit settings")}
                  </MenuItem>
                  {canOperate && active.id !== assistant.id ? (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        disabled={deletingConversationId === active.id}
                        onClick={() => void deleteConversation(active, { assistant, history })}
                      >
                        <Trash2Icon />
                        {t("Delete current conversation")}
                      </MenuItem>
                    </>
                  ) : null}
                  {canOperate ? (
                    <>
                      {active.id === assistant.id ? <MenuSeparator /> : null}
                      <MenuItem
                        variant="destructive"
                        disabled={deletingBotId === assistant.id}
                        onClick={() =>
                          void deleteBot(assistant, {
                            history,
                            botHomeId: bot?.id,
                          })
                        }
                      >
                        <Trash2Icon />
                        {t("Delete assistant")}
                      </MenuItem>
                    </>
                  ) : null}
                </MenuPopup>
              </Menu>
              <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border/70" />
            </div>
          ),
        }
      : null;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <BotThreadHeaderContext value={headerSlot}>{children}</BotThreadHeaderContext>
      </div>
      {showPanel && active && assistant && (
        <Suspense fallback={null}>
          <BotHomePanel
            data={bot}
            error={query?.error}
            active={active}
            assistant={assistant}
            history={history}
            workers={workers}
            canOperate={canOperate}
            onClose={closePanel}
          />
        </Suspense>
      )}
    </div>
  );
}
