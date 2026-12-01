import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  CheckIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  HistoryIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { useUtilityTopbarActive } from "../components/sidebar/utilityTopbarContext";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { cn, newThreadId } from "../lib/utils";
import { threadEnvironment, threadFamilies } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatDateTimeTimestamp } from "../timestampFormat";
import { AssistantAvatar, type AssistantAvatarMood } from "./AssistantAvatar";
import { AssistantSettingsDialog } from "./AssistantSettingsDialog";
import { ThreadSwarmBoardDrawer } from "./ThreadSwarmBoardDrawer";
import { useAssistantText } from "./i18n/assistantText";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

const GROK_BOT_STAGE_CLASS = cn(
  "flex min-h-0 min-w-0 flex-1 flex-col bg-background",
  "[--chat-content-max-width:44rem]",
  "[&_[data-message-role=assistant]>div]:max-w-[88%]",
  "[&_[data-message-role=assistant]>div]:rounded-3xl",
  "[&_[data-message-role=assistant]>div]:border",
  "[&_[data-message-role=assistant]>div]:border-border/55",
  "[&_[data-message-role=assistant]>div]:bg-muted/70",
  "[&_[data-message-role=assistant]>div]:px-4",
  "[&_[data-message-role=assistant]>div]:py-3",
  "dark:[&_[data-message-role=assistant]>div]:border-border/45",
  "dark:[&_[data-message-role=assistant]>div]:bg-card/90",
  "[&_[data-timeline-row-kind=sent-message]>div]:max-w-[88%]",
  "[&_[data-timeline-row-kind=sent-message]>div]:rounded-3xl",
  "[&_[data-timeline-row-kind=sent-message]>div]:border",
  "[&_[data-timeline-row-kind=sent-message]>div]:border-border/55",
  "[&_[data-timeline-row-kind=sent-message]>div]:bg-muted/70",
  "[&_[data-timeline-row-kind=sent-message]>div]:px-4",
  "[&_[data-timeline-row-kind=sent-message]>div]:py-3",
  "dark:[&_[data-timeline-row-kind=sent-message]>div]:border-border/45",
  "dark:[&_[data-timeline-row-kind=sent-message]>div]:bg-card/90",
  "[&_[data-user-message-bubble]]:rounded-3xl",
  "[&_[data-slot=composer-host]]:rounded-3xl",
  "[&_[data-chat-composer-main-surface=true]]:rounded-3xl",
  "[&_[data-chat-composer-surface=true]]:rounded-3xl",
  "[&_[data-slot=composer-shell]]:before:rounded-3xl",
  "[&_[data-slot=composer-host]]:before:rounded-3xl",
);

export function AssistantConversation({
  assistant,
  history,
  selectedId,
  isDefault,
  supported,
  canOperate,
  onBack,
  onSelect,
}: {
  assistant: EnvironmentThreadShell;
  history: ReadonlyArray<EnvironmentThreadShell>;
  selectedId?: string | undefined;
  isDefault: boolean;
  supported: boolean;
  canOperate: boolean;
  onBack?: (() => void) | undefined;
  onSelect: (id: ThreadId) => void;
}) {
  const t = useAssistantText();
  const utilityTopbarActive = useUtilityTopbarActive();
  const timestampFormat = useEnvironmentSettings(
    assistant.environmentId,
    (settings) => settings.timestampFormat,
  );
  const family = useAtomValue(threadFamilies.familyAtom(assistant.environmentId, assistant.id));
  const familyStatus = threadFamilyRead(family);
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const [dialog, setDialog] = useState<"materials" | "settings" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const profile = assistant.assistantProfile;
  const preset = profile?.kind === "butler" ? "butler" : profile?.preset;
  const requested = history.find((item) => item.id === selectedId);
  const active = requested ?? history[0] ?? assistant;
  const threadRef = scopeThreadRef(active.environmentId, active.id);
  const openNew = async () => {
    if (!canOperate || !supported || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    const threadId = newThreadId();
    const result = await create({
      environmentId: assistant.environmentId,
      input: {
        threadId,
        projectId: assistant.projectId,
        title: assistant.title,
        assistantConversationOf: assistant.id,
        modelSelection: assistant.modelSelection,
        runtimeMode: assistant.runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    creatingRef.current = false;
    setCreating(false);
    if (result._tag === "Success") {
      setMenuOpen(false);
      onSelect(threadId);
    } else {
      toastManager.add({
        type: "error",
        title: t("Could not start a conversation"),
        description: String(squashAtomCommandFailure(result)),
      });
    }
  };

  if (!profile) return null;
  const historyItems = history.map((item) => ({
    id: item.id,
    title: item.id === assistant.id ? t("First conversation") : item.title,
    time: formatDateTimeTimestamp(item.createdAt, timestampFormat),
  }));
  const activeStatus = classifyPanoramicThreadStatus(active);
  const activeMood: AssistantAvatarMood =
    activeStatus?.column === "running"
      ? "working"
      : activeStatus?.column === "needs_you"
        ? "waiting"
        : activeStatus?.column === "error"
          ? "error"
          : "idle";

  const header = (
    <header
      className={cn(
        "relative z-20 flex shrink-0 flex-col items-center px-3 pt-2.5 pb-1 sm:px-5",
        isElectron &&
          !utilityTopbarActive &&
          "drag-region wco:pr-(--workspace-native-controls-inset)",
      )}
    >
      <div className="relative flex w-full items-center justify-center">
        {onBack ? (
          <div className="absolute start-0 flex items-center [-webkit-app-region:no-drag]">
            <Button
              size="icon-sm-pill"
              variant="ghost-muted"
              aria-label={t("Back to assistants")}
              onClick={onBack}
            >
              <ArrowLeftIcon />
            </Button>
          </div>
        ) : null}

        <div className="inline-flex max-w-[min(22rem,calc(100%-5.5rem))] items-center gap-1 rounded-full border border-border/55 bg-card/95 py-1 ps-1.5 pe-1.5 shadow-2xs [-webkit-app-region:no-drag] dark:border-border/50 dark:bg-card/90">
          <AssistantAvatar
            preset={preset}
            seed={assistant.id}
            size="sm"
            mood={activeMood}
            pokeable
            hideStatusDot
          />
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label={t("Assistant options")}
                  className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-1.5 py-0.5 text-sm font-medium tracking-tight text-foreground outline-none transition-colors hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
            >
              <span className="truncate">{assistant.title}</span>
              <EllipsisIcon className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden />
            </PopoverTrigger>
            <PopoverPopup align="center" side="bottom" width="sm" padding="compact" sideOffset={8}>
              <div className="space-y-2">
                <div className="flex items-center gap-2.5 px-2 pt-0.5 pb-1">
                  <AssistantAvatar
                    preset={preset}
                    seed={assistant.id}
                    size="sm"
                    mood={activeMood}
                    hideStatusDot
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {assistant.title}
                      </span>
                      {isDefault ? (
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium leading-none text-muted-foreground">
                          {t("Primary")}
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-2xs text-muted-foreground">
                      {formatModelSlugName(active.modelSelection.model)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-0.5 border-t border-border/50 pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setDialog("materials");
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-foreground outline-none transition-colors hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span>{t("Materials and rules")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canOperate || !supported}
                    onClick={() => {
                      setMenuOpen(false);
                      setDialog("settings");
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-foreground outline-none transition-colors hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    <PencilIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span>{t("Edit settings")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={creating || !canOperate || !supported}
                    onClick={() => void openNew()}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-foreground outline-none transition-colors hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  >
                    <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span>{t("New conversation")}</span>
                  </button>
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(threadRef)}
                    onClick={() => setMenuOpen(false)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-foreground outline-none transition-colors hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <ExternalLinkIcon
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span>{t("Open full thread view")}</span>
                  </Link>
                </div>

                {historyItems.length > 1 ? (
                  <div className="space-y-1 border-t border-border/50 pt-1.5">
                    <div className="flex items-center gap-1.5 px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                      <HistoryIcon className="size-3 shrink-0" aria-hidden />
                      <span>{t("Conversation history")}</span>
                    </div>
                    <div className="max-h-44 space-y-0.5 overflow-y-auto">
                      {historyItems.map((item) => {
                        const isCurrent = item.id === active.id;
                        const itemThreadRef = scopeThreadRef(active.environmentId, item.id);
                        return (
                          <div
                            key={item.id}
                            className={cn(
                              "flex w-full items-center gap-1 rounded-lg transition-colors",
                              isCurrent ? "bg-accent/80 text-foreground" : "hover:bg-accent/55",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setMenuOpen(false);
                                onSelect(item.id);
                              }}
                              className={cn(
                                "flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                isCurrent ? "text-foreground" : "text-foreground/85",
                              )}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium leading-tight">
                                  {item.title}
                                </span>
                                <span className="block truncate text-3xs tabular-nums text-muted-foreground/75">
                                  {item.time}
                                </span>
                              </span>
                              {isCurrent ? (
                                <CheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                              ) : null}
                            </button>
                            <Link
                              to="/$environmentId/$threadId"
                              params={buildThreadRouteParams(itemThreadRef)}
                              onClick={() => setMenuOpen(false)}
                              title={t("Open full thread view")}
                              aria-label={`${t("Open full thread view")} · ${item.title}`}
                              className="me-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-background/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            >
                              <ExternalLinkIcon className="size-3" aria-hidden />
                            </Link>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </PopoverPopup>
          </Popover>
        </div>

        <div className="absolute end-0 flex items-center gap-1.5 [-webkit-app-region:no-drag]">
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(threadRef)}
            data-assistant-open-full-thread=""
            title={t("Open full thread view")}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border/55 bg-card/95 px-2.5 text-xs font-medium text-foreground/85 shadow-2xs outline-none transition-colors hover:bg-accent/65 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:border-border/50 dark:bg-card/90"
          >
            <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="hidden sm:inline">{t("Open full thread")}</span>
          </Link>
          <ThreadSwarmBoardDrawer
            environmentId={active.environmentId}
            watchActive={activeMood === "working"}
            candidateIds={[
              active.id,
              active.lineage?.rootThreadId,
              active.lineage?.parentThreadId,
              active.activeProviderThreadId,
            ]}
          />
        </div>
      </div>

      {(!supported || familyStatus === "failed") && (
        <p className="mt-1.5 text-center text-xs text-muted-foreground" role="status">
          {t(
            !supported
              ? "Update the environment to enable assistant settings and new conversations."
              : "Could not load conversation history",
          )}
        </p>
      )}
    </header>
  );

  const greeting = (
    <div className="assistant-hub-enter mx-auto my-auto flex w-full max-w-md flex-col items-center gap-3 px-6 py-10 text-center motion-reduce:animate-none">
      <AssistantAvatar
        preset={preset}
        seed={assistant.id}
        size="lg"
        mood={activeMood}
        pokeable
        hideStatusDot
      />
      <div className="space-y-1.5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {assistant.title}
        </h2>
        <p className="wrap-anywhere text-sm leading-relaxed text-muted-foreground">
          {t("Hi, I'm {name}. Here's what I can help with: {role}", {
            name: assistant.title,
            role: profile.role,
          })}
        </p>
      </div>
    </div>
  );

  return (
    <div data-grok-bot-stage="true" className={GROK_BOT_STAGE_CLASS}>
      {selectedId !== undefined && !requested && familyStatus === "pending" ? (
        <>
          {header}
          <p className="p-6 text-center text-sm text-muted-foreground" role="status">
            {t("Loading conversations…")}
          </p>
        </>
      ) : (
        <ThreadRouteView
          key={scopedThreadKey(threadRef)}
          target={{ kind: "server", threadRef }}
          assistantConversation={{ name: assistant.title, header, greeting }}
        />
      )}
      {dialog && (
        <AssistantSettingsDialog
          assistant={assistant}
          mode={dialog}
          canSave={canOperate && supported}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
