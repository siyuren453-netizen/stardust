import type { ComponentProps } from "react";
import type { AssistantAvatar } from "./AssistantAvatar";
import { BotGroupFaceCluster } from "./BotGroupFaceCluster";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  EraserIcon,
  FolderIcon,
  OctagonXIcon,
  PlusIcon,
  Settings2Icon,
  ShieldCheckIcon,
  CalendarClockIcon,
  ListTodoIcon,
  MessageSquarePlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { PageTopBar } from "../components/shell/PageTopBar";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { useAssistantText } from "./i18n/assistantText";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  setGroupRoomParticipantsPanelOpen,
  updateGroupRoom,
  type GroupChatRoom,
  type GroupRoomExecutionMode,
  type GroupRoomMode,
} from "./orchestratorRooms";

interface GroupChatRoomsTopBarProps {
  readonly activeRoom: GroupChatRoom | null;
  readonly activeProject: EnvironmentProject | null;
  readonly liveProjects: readonly EnvironmentProject[];
  readonly summarized: boolean;
  readonly isActiveRoomRunning: boolean;
  readonly anyMemberThreadRunning: boolean;
  readonly stoppingAll: boolean;
  readonly showParticipantsPanel: boolean;
  readonly handleStopAll: () => Promise<void>;
  readonly handleContinueDiscussion: () => void;
  readonly handleCreateRoom: () => void;
  readonly resetMemberForm: () => void;
  readonly roomMemberAvatar: (
    member: GroupChatRoom["participants"][number],
  ) => ComponentProps<typeof AssistantAvatar>["preset"];
  readonly itemsOpen: boolean;
  readonly onToggleItems: () => void;
  readonly onSchedule: () => void;
  readonly onNewTopic: () => void;
  readonly onClearTimeline: () => void;
  readonly onDeleteRoom: (room: GroupChatRoom) => void;
}

export function GroupChatRoomsTopBar({
  activeRoom,
  activeProject,
  liveProjects,
  summarized,
  isActiveRoomRunning,
  anyMemberThreadRunning,
  stoppingAll,
  showParticipantsPanel,
  handleStopAll,
  handleContinueDiscussion,
  handleCreateRoom,
  resetMemberForm,
  roomMemberAvatar,
  itemsOpen,
  onToggleItems,
  onSchedule,
  onNewTopic,
  onClearTimeline,
  onDeleteRoom,
}: GroupChatRoomsTopBarProps) {
  const { t } = useOrchestratorRoomsText();
  const assistantText = useAssistantText();
  const [roomOptionsOpen, setRoomOptionsOpen] = useState(false);
  const activeExecutionMode: GroupRoomExecutionMode = activeRoom?.executionMode ?? "readonly";

  return (
    <PageTopBar
      title={
        <span className="flex min-w-0 items-center gap-2">
          <BotGroupFaceCluster
            participants={activeRoom?.participants ?? []}
            environmentId={activeProject?.environmentId}
            preset={roomMemberAvatar}
          />
          <span className="truncate">{activeRoom?.name ?? t("Group chat rooms")}</span>
        </span>
      }
      tags={
        activeRoom ? (
          <>
            <SharedTooltipTrigger
              label={
                activeExecutionMode === "readonly"
                  ? t("Execution mode readonly hint")
                  : t("Execution mode collaborative hint")
              }
              render={
                <Badge
                  size="sm"
                  variant={activeExecutionMode === "readonly" ? "secondary" : "warning"}
                >
                  <ShieldCheckIcon aria-hidden className="size-3" />
                  {activeExecutionMode === "readonly"
                    ? t("Execution mode readonly")
                    : t("Execution mode collaborative")}
                </Badge>
              }
            />
            {summarized ? (
              <Badge size="sm" variant="success">
                {assistantText("Summarized")}
              </Badge>
            ) : null}
            {activeProject ? (
              <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                <FolderIcon className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{activeProject.title}</span>
              </span>
            ) : null}
          </>
        ) : null
      }
      actions={
        activeRoom ? (
          <>
            {isActiveRoomRunning || anyMemberThreadRunning ? (
              <Button
                size="xs"
                variant="outline"
                disabled={stoppingAll}
                onClick={() => void handleStopAll()}
              >
                <OctagonXIcon />
                {t(stoppingAll ? "Stopping all" : "Stop all")}
              </Button>
            ) : (
              <Button size="xs" variant="ghost-muted" onClick={handleContinueDiscussion}>
                {t("Continue discussion")}
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost-muted"
              aria-expanded={showParticipantsPanel}
              onClick={() => setGroupRoomParticipantsPanelOpen(!showParticipantsPanel)}
            >
              {t(showParticipantsPanel ? "Hide participants" : "Add participant")}
            </Button>
            <SharedTooltipTrigger
              label={t("New topic")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("New topic")}
                  disabled={isActiveRoomRunning || anyMemberThreadRunning}
                  onClick={onNewTopic}
                >
                  <MessageSquarePlusIcon aria-hidden />
                </Button>
              }
            />
            <SharedTooltipTrigger
              label={t("Scheduled tasks")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Scheduled tasks")}
                  disabled={!activeProject}
                  onClick={onSchedule}
                >
                  <CalendarClockIcon aria-hidden />
                </Button>
              }
            />
            <SharedTooltipTrigger
              label={t("Group work items")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Group work items")}
                  aria-expanded={itemsOpen}
                  disabled={!activeProject}
                  onClick={onToggleItems}
                >
                  <ListTodoIcon aria-hidden />
                </Button>
              }
            />
            <Popover open={roomOptionsOpen} onOpenChange={setRoomOptionsOpen}>
              <PopoverTrigger
                render={
                  <Button size="icon-xs" variant="ghost-muted" aria-label={t("Room options")} />
                }
              >
                <Settings2Icon />
              </PopoverTrigger>
              <PopoverPopup align="end" width="sm" padding="compact">
                <div className="flex flex-col gap-2">
                  {/* Project selector */}
                  <div className="min-w-0">
                    <Select
                      value={activeRoom.projectKey}
                      onValueChange={(value) => {
                        if (typeof value === "string") {
                          updateGroupRoom(activeRoom.id, { projectKey: value });
                          resetMemberForm();
                        }
                      }}
                      disabled={isActiveRoomRunning || liveProjects.length === 0}
                    >
                      <SelectTrigger
                        size="compact"
                        className="w-full min-w-0"
                        aria-label={t("Room project")}
                      >
                        <SelectValue>
                          {activeProject ? activeProject.title : t("Select project")}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {liveProjects.map((project) => {
                          const key = `${project.environmentId}:${project.id}`;
                          return (
                            <SelectItem key={key} value={key}>
                              {project.title}
                            </SelectItem>
                          );
                        })}
                      </SelectPopup>
                    </Select>
                  </div>

                  {/* Discussion mode switch */}
                  <div
                    role="group"
                    aria-label={t("Mode parallel")}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border/70 bg-background/80 p-0.5"
                  >
                    {(["parallel", "turn-based"] as readonly GroupRoomMode[]).map((mode) => {
                      const active = activeRoom.mode === mode;
                      return (
                        <SharedTooltipTrigger
                          key={mode}
                          label={
                            mode === "parallel"
                              ? t("Mode parallel hint")
                              : t("Mode turn-based hint")
                          }
                          render={
                            <button
                              type="button"
                              disabled={isActiveRoomRunning}
                              onClick={() => updateGroupRoom(activeRoom.id, { mode })}
                              className={cn(
                                "min-h-7 flex-1 cursor-pointer rounded-md px-2 py-1 text-2xs font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60 sm:min-h-0",
                                active
                                  ? "bg-accent text-foreground"
                                  : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {mode === "parallel" ? t("Mode parallel") : t("Mode turn-based")}
                            </button>
                          }
                        />
                      );
                    })}
                  </div>

                  {/* Safety / execution mode switch */}
                  <div
                    role="group"
                    aria-label={t("Execution mode")}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border/70 bg-background/80 p-0.5"
                  >
                    {(["readonly", "collaborative"] as readonly GroupRoomExecutionMode[]).map(
                      (execMode) => {
                        const active = activeExecutionMode === execMode;
                        return (
                          <SharedTooltipTrigger
                            key={execMode}
                            label={
                              execMode === "readonly"
                                ? t("Execution mode readonly hint")
                                : t("Execution mode collaborative hint")
                            }
                            render={
                              <button
                                type="button"
                                disabled={isActiveRoomRunning}
                                onClick={() =>
                                  updateGroupRoom(activeRoom.id, { executionMode: execMode })
                                }
                                className={cn(
                                  "min-h-7 flex-1 cursor-pointer rounded-md px-2 py-1 text-2xs font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60 sm:min-h-0",
                                  active
                                    ? "bg-accent text-foreground"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {execMode === "readonly"
                                  ? t("Execution mode readonly")
                                  : t("Execution mode collaborative")}
                              </button>
                            }
                          />
                        );
                      },
                    )}
                  </div>

                  {/* Scout-first shared context toggle (parallel mode) */}
                  {activeRoom.mode === "parallel" ? (
                    <SharedTooltipTrigger
                      label={t("Scout first hint")}
                      render={
                        <button
                          type="button"
                          role="switch"
                          aria-checked={activeRoom.scoutFirst === true}
                          disabled={isActiveRoomRunning}
                          onClick={() =>
                            updateGroupRoom(activeRoom.id, {
                              scoutFirst: activeRoom.scoutFirst !== true,
                            })
                          }
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-2xs font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60",
                            activeRoom.scoutFirst === true
                              ? "border-primary/50 bg-accent text-foreground"
                              : "border-border/70 bg-background/80 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <span>{t("Scout first")}</span>
                          <span
                            aria-hidden
                            className={cn(
                              "h-2.5 w-[2.5px] rounded-full",
                              activeRoom.scoutFirst === true
                                ? "bg-primary"
                                : "bg-muted-foreground/30",
                            )}
                          />
                        </button>
                      }
                    />
                  ) : null}

                  <div className="flex flex-wrap gap-1 pt-1">
                    <Button size="xs" variant="ghost-muted" onClick={handleCreateRoom}>
                      <PlusIcon />
                      {t("New room")}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      disabled={!activeRoom.messages.length || isActiveRoomRunning}
                      onClick={() => {
                        setRoomOptionsOpen(false);
                        onClearTimeline();
                      }}
                    >
                      <EraserIcon />
                      {t("Clear timeline")}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      disabled={isActiveRoomRunning}
                      onClick={() => {
                        setRoomOptionsOpen(false);
                        onDeleteRoom(activeRoom);
                      }}
                    >
                      <Trash2Icon />
                      {t("Delete room")}
                    </Button>
                  </div>
                </div>
              </PopoverPopup>
            </Popover>
          </>
        ) : undefined
      }
    />
  );
}
