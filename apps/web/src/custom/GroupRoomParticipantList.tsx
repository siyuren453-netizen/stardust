import { BotGroupMemberAvatar } from "./BotGroupFaceCluster";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import {
  ArrowUpRightIcon,
  PencilIcon,
  Trash2Icon,
  UnlinkIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { shortModelName } from "./GroupRoomsSidebarList";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  bindGroupRoomParticipantThread,
  updateGroupRoomParticipant,
  parseRoomProjectKey,
  type GroupChatRoom,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import { formatParticipantEffortLabel } from "./groupRoomPageLogic";

export function GroupRoomParticipantList({
  activeRoom,
  threadShellByKey,
  isActiveRoomRunning,
  handleStartEditParticipant,
  handleRemoveParticipant,
  openThreadPrimary,
}: {
  readonly activeRoom: GroupChatRoom;
  readonly threadShellByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly isActiveRoomRunning: boolean;
  readonly handleStartEditParticipant: (member: GroupRoomParticipant) => void;
  readonly handleRemoveParticipant: (member: GroupRoomParticipant) => void;
  readonly openThreadPrimary: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const { t } = useOrchestratorRoomsText();
  return activeRoom.participants.length > 0 ? (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {activeRoom.participants.map((member) => {
        const boundShell = member.threadRef
          ? (threadShellByKey.get(
              `${member.threadRef.environmentId}:${member.threadRef.threadId}`,
            ) ?? null)
          : null;
        const projectEnvironment = parseRoomProjectKey(activeRoom.projectKey)?.environmentId as
          | EnvironmentId
          | undefined;
        const conversation =
          member.threadRef ??
          member.assistantRef ??
          (projectEnvironment && member.assistantThreadId
            ? { environmentId: projectEnvironment, threadId: member.assistantThreadId }
            : undefined);
        const activeStatus = boundShell ? classifyPersonalActiveThread(boundShell) : null;
        const effortLabel = formatParticipantEffortLabel(member.modelOptions);
        return (
          <div
            key={member.id}
            className="flex min-w-0 flex-col justify-between gap-2 rounded-lg border border-border/60 bg-background/85 p-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <BotGroupMemberAvatar
                  member={member}
                  environmentId={projectEnvironment}
                  seed={member.id}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-stardust-body font-semibold text-foreground">
                      {member.name}
                    </span>
                    <span className="truncate font-mono text-2xs text-muted-foreground">
                      @{member.handle}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 truncate font-mono text-2xs text-muted-foreground">
                    <span className="truncate">{shortModelName(member.model)}</span>
                    {effortLabel ? (
                      <Badge size="sm" variant="secondary">
                        {effortLabel}
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <SharedTooltipTrigger
                  label={t(member.muted === true ? "Unmute member" : "Mute member")}
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost-muted"
                      aria-label={t(member.muted === true ? "Unmute member" : "Mute member")}
                      aria-pressed={member.muted === true}
                      disabled={isActiveRoomRunning}
                      onClick={() =>
                        updateGroupRoomParticipant(activeRoom.id, member.id, {
                          muted: member.muted !== true,
                        })
                      }
                    >
                      {member.muted === true ? (
                        <VolumeXIcon aria-hidden />
                      ) : (
                        <Volume2Icon aria-hidden />
                      )}
                    </Button>
                  }
                />
                <SharedTooltipTrigger
                  label={t("Edit participant")}
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost-muted"
                      aria-label={t("Edit participant")}
                      disabled={isActiveRoomRunning}
                      onClick={() => handleStartEditParticipant(member)}
                    >
                      <PencilIcon aria-hidden />
                    </Button>
                  }
                />
                <SharedTooltipTrigger
                  label={t("Remove participant")}
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost-destructive"
                      aria-label={t("Remove participant")}
                      disabled={isActiveRoomRunning}
                      onClick={() => handleRemoveParticipant(member)}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  }
                />
              </div>
            </div>

            {member.rolePrompt.length > 0 ? (
              <p className="line-clamp-2 text-2xs text-muted-foreground">{member.rolePrompt}</p>
            ) : null}

            <div className="flex items-center justify-between gap-1.5 border-t border-border/50 pt-1.5 text-2xs">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground">
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    activeStatus?.kind === "running"
                      ? "bg-sidebar-running-dot"
                      : activeStatus?.kind === "error"
                        ? "bg-destructive"
                        : member.threadRef
                          ? "bg-success"
                          : "bg-muted-foreground/40",
                  )}
                />
                <span className="truncate">
                  {member.threadRef
                    ? t("Participant bound thread")
                    : t("Participant no thread yet")}
                </span>
              </span>

              {conversation ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  {member.threadRef ? (
                    <SharedTooltipTrigger
                      label={t("Reset participant thread")}
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost-muted"
                          aria-label={t("Reset participant thread")}
                          disabled={isActiveRoomRunning}
                          onClick={() =>
                            bindGroupRoomParticipantThread(activeRoom.id, member.id, null)
                          }
                        >
                          <UnlinkIcon aria-hidden />
                        </Button>
                      }
                    />
                  ) : null}
                  <SharedTooltipTrigger
                    label={t("Open source thread")}
                    render={
                      <Button
                        size="icon-micro"
                        variant="ghost-muted"
                        aria-label={t("Open source thread")}
                        onClick={() =>
                          openThreadPrimary(
                            conversation.environmentId as EnvironmentId,
                            conversation.threadId as ThreadId,
                          )
                        }
                      >
                        <ArrowUpRightIcon aria-hidden />
                      </Button>
                    }
                  />
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  ) : null;
}
