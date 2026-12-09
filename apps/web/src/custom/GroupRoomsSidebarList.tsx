import { toastManager } from "../components/ui/toast";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerConfig,
  type ServerProviderModel,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import { humanizeModelSlug } from "~/lib/humanizeModelSlug";
import { useNowMinute } from "../hooks/useNowMinute";
import { formatLocalizedRelativeTime, shortRepoName } from "./directionAFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { stopGroupRoomRun } from "./groupRoomRunManager";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  collectOrphanedGroupRoomThreadRefs,
  createGroupRoom,
  deleteGroupRoom,
  getGroupRoomsSnapshot,
  GROUP_ROOM_DEFAULT_ROUNDS,
  normalizeParticipantHandle,
  setActiveGroupRoom,
  setGroupRoomParticipantsPanelOpen,
  updateGroupRoom,
  useGroupChatRoomsState,
  type GroupChatRoom,
  type GroupRoomParticipant,
} from "./orchestratorRooms";

export interface ModelCatalogOption {
  readonly key: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly providerName: string;
  readonly providerModels: ReadonlyArray<ServerProviderModel>;
  readonly model: string;
  readonly modelName: string;
  readonly ready: boolean;
}

export function shortModelName(raw: string | null | undefined): string {
  return humanizeModelSlug(raw) ?? "";
}

export function buildModelCatalogOptions(
  project: EnvironmentProject | null,
  serverConfig: ServerConfig | undefined,
): readonly ModelCatalogOption[] {
  if (!project || !serverConfig) return [];
  const entries = providerInstanceEntriesFor(
    serverConfig.providers,
    serverConfig.settings ?? DEFAULT_SERVER_SETTINGS,
    project.id,
  );
  const options: ModelCatalogOption[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry.enabled || !entry.isAvailable) continue;
    const ready = isProviderInstancePickerReady(entry);
    for (const model of entry.models) {
      const key = `${entry.instanceId}::${model.slug}`;
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({
        key,
        providerInstanceId: entry.instanceId,
        driverKind: entry.driverKind,
        providerName: entry.displayName,
        providerModels: entry.models,
        model: model.slug,
        modelName: model.name || shortModelName(model.slug),
        ready,
      });
    }
  }
  return options;
}

function suggestInitialParticipants(
  catalog: readonly ModelCatalogOption[],
): readonly Omit<GroupRoomParticipant, "id">[] {
  if (catalog.length === 0) return [];
  const readyFirst = [
    ...catalog.filter((item) => item.ready),
    ...catalog.filter((item) => !item.ready),
  ];
  const picked: ModelCatalogOption[] = [];
  const seenProviders = new Set<string>();

  for (const option of readyFirst) {
    if (picked.length >= 2) break;
    if (seenProviders.has(option.providerInstanceId)) continue;
    seenProviders.add(option.providerInstanceId);
    picked.push(option);
  }
  for (const option of readyFirst) {
    if (picked.length >= 2) break;
    if (picked.some((existing) => existing.key === option.key)) continue;
    picked.push(option);
  }

  return picked.map((option, index) => {
    const baseName = option.providerName.trim() || shortModelName(option.model);
    const name =
      picked.filter((item) => item.providerName === option.providerName).length > 1
        ? `${baseName} (${shortModelName(option.model)})`
        : baseName;
    const handle = normalizeParticipantHandle(
      picked.length > 1 && index > 0 && baseName === picked[0]!.providerName
        ? `${baseName}-${index + 1}`
        : baseName,
      `model-${index + 1}`,
    );
    return {
      name,
      handle,
      providerInstanceId: option.providerInstanceId,
      model: option.model,
      rolePrompt: "",
    };
  });
}

export function createDefaultGroupRoom(input: {
  readonly defaultProject: EnvironmentProject | null;
  readonly serverConfigsByEnv: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly roomName: string;
}): GroupChatRoom | null {
  const project = input.defaultProject;
  const projectKey = project ? `${project.environmentId}:${project.id}` : "";
  const catalog = project
    ? buildModelCatalogOptions(project, input.serverConfigsByEnv.get(project.environmentId))
    : [];
  const initialMembers = suggestInitialParticipants(catalog);
  const created = createGroupRoom({
    name: input.roomName,
    projectKey,
    mode: "parallel",
    executionMode: "readonly",
    maxRounds: GROUP_ROOM_DEFAULT_ROUNDS,
    participants: initialMembers,
  });
  if (created && initialMembers.length === 0) {
    setGroupRoomParticipantsPanelOpen(true);
  }
  return created;
}

function deleteGroupRoomSafely(input: {
  readonly roomId: string;
  readonly deleteUnderlyingThreads: boolean;
  readonly connectedSet: ReadonlySet<EnvironmentId>;
}): void {
  const orphanedThreadRefs = input.deleteUnderlyingThreads
    ? collectOrphanedGroupRoomThreadRefs(getGroupRoomsSnapshot().rooms, input.roomId)
    : [];
  void stopGroupRoomRun(input.roomId, {
    appendAbortNotice: false,
    resetAfterStop: true,
  })
    .then(() => {
      deleteGroupRoom(input.roomId);
      if (!input.deleteUnderlyingThreads) return;
      for (const ref of orphanedThreadRefs) {
        const envId = ref.environmentId as EnvironmentId;
        if (
          !input.connectedSet.has(envId) ||
          !readEnvironmentScope(envId, AuthOrchestrationOperateScope)
        ) {
          continue;
        }
        void runAtomCommand(
          appAtomRegistry,
          threadEnvironment.delete,
          {
            environmentId: envId,
            input: { threadId: ref.threadId as ThreadId },
          },
          { reportFailure: false },
        ).catch(() => undefined);
      }
    })
    .catch((error) => toastManager.add({ type: "error", title: String(error) }));
}

export function GroupRoomDeleteDialog({
  room,
  connectedSet,
  onClose,
  onDeleted,
}: {
  readonly room: GroupChatRoom | null;
  readonly connectedSet: ReadonlySet<EnvironmentId>;
  readonly onClose: () => void;
  readonly onDeleted?: (roomId: string) => void;
}) {
  const { t } = useOrchestratorRoomsText();
  const [deleteUnderlyingThreads, setDeleteUnderlyingThreads] = useState(false);

  const orphanedCount =
    room !== null
      ? collectOrphanedGroupRoomThreadRefs(getGroupRoomsSnapshot().rooms, room.id).length
      : 0;

  const handleClose = () => {
    setDeleteUnderlyingThreads(false);
    onClose();
  };

  const handleConfirm = () => {
    if (!room) return;
    const roomId = room.id;
    deleteGroupRoomSafely({
      roomId,
      deleteUnderlyingThreads,
      connectedSet,
    });
    setDeleteUnderlyingThreads(false);
    onDeleted?.(roomId);
    onClose();
  };

  return (
    <AlertDialog
      open={room !== null}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("Delete room confirm title", { name: room?.name ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t("Delete room confirm description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="flex cursor-pointer items-center gap-2 px-6 pb-2 text-xs text-muted-foreground select-none">
          <Checkbox
            checked={deleteUnderlyingThreads}
            onCheckedChange={(checked) => setDeleteUnderlyingThreads(checked === true)}
          />
          <span>
            {orphanedCount > 0
              ? t("Delete underlying threads count", { count: orphanedCount })
              : t("Delete underlying threads option")}
          </span>
        </label>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline">{t("Cancel")}</Button>} />
          <Button variant="destructive" onClick={handleConfirm}>
            {t("Confirm delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function GroupRoomsSidebarList() {
  const gt = useGT();
  const { t } = useOrchestratorRoomsText();
  const roomsState = useGroupChatRoomsState();
  const projects = useProjects();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const nowMs = Date.parse(useNowMinute());

  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [roomPendingDelete, setRoomPendingDelete] = useState<GroupChatRoom | null>(null);

  const connectedSet = new Set<EnvironmentId>(connectedEnvironmentIds);
  const liveProjects = projects.filter((project) => project.archivedAt == null);
  const projectByKey = new Map<string, EnvironmentProject>();
  for (const project of projects) {
    projectByKey.set(`${project.environmentId}:${project.id}`, project);
  }

  const defaultProject =
    liveProjects.find((project) => connectedSet.has(project.environmentId)) ??
    liveProjects[0] ??
    null;

  const activeRoom =
    roomsState.rooms.find((room) => room.id === roomsState.activeRoomId) ??
    roomsState.rooms[0] ??
    null;

  const handleCreateRoom = () => {
    const serverConfigsByEnv = appAtomRegistry.get(environmentServerConfigsAtom);
    createDefaultGroupRoom({
      defaultProject,
      serverConfigsByEnv,
      roomName: t("Default room name", { index: roomsState.rooms.length + 1 }),
    });
  };

  const handleStartRename = (room: GroupChatRoom) => {
    setRenamingRoomId(room.id);
    setRenameDraft(room.name);
  };

  const handleCommitRename = () => {
    if (!renamingRoomId) return;
    const trimmed = renameDraft.trim();
    if (trimmed.length > 0) {
      updateGroupRoom(renamingRoomId, { name: trimmed });
    }
    setRenamingRoomId(null);
    setRenameDraft("");
  };

  return (
    <nav aria-label={t("Rooms sidebar title")} className="a-threads">
      <div>
        <div className="a-group-head">
          <span>{t("Rooms sidebar title")}</span>
          <button
            type="button"
            aria-label={t("New room")}
            onClick={handleCreateRoom}
            className="a-icon-btn size-5.5"
          >
            <PlusIcon aria-hidden="true" className="size-3.25" />
          </button>
        </div>

        {roomsState.rooms.map((room) => {
          const selected = activeRoom?.id === room.id;
          const isRenaming = renamingRoomId === room.id;
          const roomProject = projectByKey.get(room.projectKey);
          const projShort = roomProject?.title
            ? shortRepoName(stardustDisplayText(roomProject.title))
            : gt("Workspace");
          const running = room.messages.some((message) => message.status === "streaming");
          const lastMsg = room.messages.at(-1);
          const statusOrTime = running
            ? gt("Running")
            : lastMsg?.createdAt
              ? formatLocalizedRelativeTime(lastMsg.createdAt, nowMs, gt)
              : gt("Ready to start");

          if (isRenaming) {
            return (
              <div key={room.id} className="flex min-w-0 items-center gap-1 px-1 py-1">
                <Input
                  size="compact"
                  value={renameDraft}
                  onChange={(event) => setRenameDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") handleCommitRename();
                    if (event.key === "Escape") setRenamingRoomId(null);
                  }}
                  aria-label={t("Room name")}
                />
                <Button
                  size="icon-micro"
                  variant="ghost"
                  aria-label={t("Save")}
                  onClick={handleCommitRename}
                >
                  <CheckIcon aria-hidden />
                </Button>
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={t("Cancel")}
                  onClick={() => setRenamingRoomId(null)}
                >
                  <XIcon aria-hidden />
                </Button>
              </div>
            );
          }

          return (
            <div key={room.id} className="group relative flex items-center">
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                className="a-room-list-item"
                onClick={() => setActiveGroupRoom(room.id)}
              >
                <span className="a-room-list-top">
                  <span className="truncate">{room.name}</span>
                  <span className="a-agent-time a-tnum shrink-0">
                    {gt("{count} members", { count: room.participants.length })}
                  </span>
                </span>
                <span className="a-room-list-sub truncate">
                  {projShort} · {statusOrTime}
                </span>
              </button>

              <div className="pointer-events-none absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded bg-(--a-bg-card)/90 px-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
                <SharedTooltipTrigger
                  label={t("Rename room")}
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost-muted"
                      aria-label={t("Rename room")}
                      onClick={() => handleStartRename(room)}
                    >
                      <PencilIcon aria-hidden />
                    </Button>
                  }
                />
                <SharedTooltipTrigger
                  label={t("Delete room")}
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost-destructive"
                      aria-label={t("Delete room")}
                      onClick={() => setRoomPendingDelete(room)}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  }
                />
              </div>
            </div>
          );
        })}
      </div>

      <GroupRoomDeleteDialog
        room={roomPendingDelete}
        connectedSet={connectedSet}
        onClose={() => setRoomPendingDelete(null)}
      />
    </nav>
  );
}
