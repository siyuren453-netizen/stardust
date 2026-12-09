import type { ComponentProps } from "react";
import type { AssistantAvatar } from "./AssistantAvatar";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import {
  EraserIcon,
  OctagonXIcon,
  PlusIcon,
  CalendarClockIcon,
  ListTodoIcon,
  MessageSquarePlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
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
import { shortRepoName } from "./directionAFormat";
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
  isActiveRoomRunning,
  anyMemberThreadRunning,
  stoppingAll,
  showParticipantsPanel,
  handleStopAll,
  handleCreateRoom,
  resetMemberForm,
  onToggleItems,
  onSchedule,
  onNewTopic,
  onClearTimeline,
  onDeleteRoom,
}: GroupChatRoomsTopBarProps) {
  const gt = useGT();
  const { t } = useOrchestratorRoomsText();
  const [roomOptionsOpen, setRoomOptionsOpen] = useState(false);
  const activeExecutionMode: GroupRoomExecutionMode = activeRoom?.executionMode ?? "readonly";
  const projectShort = activeProject ? shortRepoName(activeProject.title) : null;

  return (
    <div className="a-chat-head">
      <div className="a-chat-title-wrap">
        <h1 className="a-chat-title truncate">{activeRoom?.name ?? t("Group chat rooms")}</h1>
        {activeRoom ? (
          <span className="a-chat-meta">
            {projectShort ? (
              <>
                <span>{projectShort}</span>
                <span className="a-chat-meta-sep" aria-hidden="true">
                  ·
                </span>
              </>
            ) : null}
            <span>{gt("Local")}</span>
            <span className="a-chat-meta-sep" aria-hidden="true">
              ·
            </span>
            <span>
              {activeExecutionMode === "readonly"
                ? t("Execution mode readonly")
                : t("Execution mode collaborative")}
            </span>
          </span>
        ) : null}
      </div>

      {activeRoom ? (
        <div className="a-bot-head-actions">
          {isActiveRoomRunning || anyMemberThreadRunning ? (
            <button
              type="button"
              className="a-head-tool-btn"
              disabled={stoppingAll}
              onClick={() => void handleStopAll()}
            >
              <OctagonXIcon className="size-3.5" aria-hidden="true" />
              <span>{t(stoppingAll ? "Stopping all" : "Stop all")}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="a-head-tool-btn"
            aria-expanded={showParticipantsPanel}
            onClick={() => setGroupRoomParticipantsPanelOpen(!showParticipantsPanel)}
          >
            {t(showParticipantsPanel ? "Hide participants" : "Add participant")}
          </button>
          <Popover open={roomOptionsOpen} onOpenChange={setRoomOptionsOpen}>
            <PopoverTrigger
              render={
                <button type="button" className="a-head-tool-btn" aria-label={t("Room options")} />
              }
            >
              {gt("Room settings")}
            </PopoverTrigger>
            <PopoverPopup align="end" width="sm" padding="compact">
              <div className="flex flex-col gap-2">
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
                          mode === "parallel" ? t("Mode parallel hint") : t("Mode turn-based hint")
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
                            "size-2 rounded-full",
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
                    disabled={isActiveRoomRunning || anyMemberThreadRunning}
                    onClick={() => {
                      setRoomOptionsOpen(false);
                      onNewTopic();
                    }}
                  >
                    <MessageSquarePlusIcon />
                    {t("New topic")}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={!activeProject}
                    onClick={() => {
                      setRoomOptionsOpen(false);
                      onSchedule();
                    }}
                  >
                    <CalendarClockIcon />
                    {t("Scheduled tasks")}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={!activeProject}
                    onClick={() => {
                      setRoomOptionsOpen(false);
                      onToggleItems();
                    }}
                  >
                    <ListTodoIcon />
                    {t("Group work items")}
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
        </div>
      ) : null}
    </div>
  );
}
