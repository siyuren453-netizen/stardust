import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2ThreadProjection,
  type ProviderInstanceId,
  type ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  Columns2Icon,
  CompassIcon,
  EraserIcon,
  MessagesSquareIcon,
  OctagonXIcon,
  PencilIcon,
  PlusIcon,
  SendIcon,
  ShieldAlertIcon,
  Trash2Icon,
  UnlinkIcon,
  UserPlusIcon,
  UsersIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { getMainAppHref, useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { cn, newMessageId, newThreadId } from "../lib/utils";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell, useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentSummaries } from "../state/presentation";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { environmentThreadStateAtom, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../types";
import type { UiLocale } from "~/i18n";
import { m } from "~/i18n/messages";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import {
  collectRunningGroupRoomThreads,
  stopGroupRoomRuns,
  type ActiveRoomRunSession,
} from "./groupRoomRuns";
import {
  orchestratorRoomsText,
  useOrchestratorRoomsText,
  type OrchestratorRoomsCopyKey,
} from "./i18n/orchestratorRoomsText";
import {
  addGroupRoomParticipant,
  appendGroupRoomMessage,
  bindGroupRoomParticipantThread,
  buildRoomTurnPrompt,
  canAdvanceGroupRoomRound,
  clampGroupRoomMaxRounds,
  clearGroupRoomMessages,
  createGroupRoom,
  deleteGroupRoom,
  getGroupRoomsSnapshot,
  GROUP_ROOM_DEFAULT_ROUNDS,
  GROUP_ROOM_MAX_PARTICIPANTS,
  GROUP_ROOM_MAX_ROUNDS,
  GROUP_ROOM_MIN_ROUNDS,
  normalizeParticipantHandle,
  parseRoomProjectKey,
  removeGroupRoomParticipant,
  resolveMentionedParticipants,
  setActiveGroupRoom,
  updateGroupRoom,
  updateGroupRoomMessage,
  updateGroupRoomParticipant,
  useGroupChatRoomsState,
  type GroupChatRoom,
  type GroupRoomMessage,
  type GroupRoomMessageStatus,
  type GroupRoomMode,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import { dispatchOpenInSplitEvent } from "./panoramicDashboard.logic";

interface ModelCatalogOption {
  readonly key: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerName: string;
  readonly model: string;
  readonly modelName: string;
  readonly ready: boolean;
}

interface TurnWaitResult {
  readonly outcome: "done" | "error" | "aborted";
  readonly text: string;
  readonly runId?: string | undefined;
  readonly error?: string | undefined;
  readonly reason?: "timeout" | "offline" | undefined;
}

const ROUND_BUDGET_OPTIONS = [1, 2, 3, 4, 5, 6] as const;
const TURN_WAIT_TIMEOUT_MS = 3 * 60 * 1000;

function formatTurnGuardNotice(
  reason: "timeout" | "offline",
  locale: UiLocale,
  participantName?: string,
): string {
  if (reason === "offline") {
    return orchestratorRoomsText("Room environment offline", undefined, locale);
  }
  const timedOut = m(msg("Timed out"));
  const fallback = orchestratorRoomsText("System run failed fallback", undefined, locale);
  const summary = `${timedOut} (3m) · ${fallback}`;
  return participantName ? `${participantName}: ${summary}` : summary;
}

function interruptParticipantThreadBestEffort(ref: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}): Promise<unknown> {
  if (!readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) {
    return Promise.resolve();
  }
  return runAtomCommand(
    appAtomRegistry,
    threadEnvironment.interruptTurn,
    {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId },
    },
    { reportFailure: false },
  ).catch(() => undefined);
}

function isRunningThread(shell: EnvironmentThreadShell | null | undefined): boolean {
  return shell != null && classifyPersonalActiveThread(shell)?.kind === "running";
}

function stopRoomRuns(roomId: string, session: ActiveRoomRunSession | null): Promise<void> {
  return stopGroupRoomRuns(
    roomId,
    session,
    (ref) => isRunningThread(readThreadShell(ref)),
    interruptParticipantThreadBestEffort,
  );
}

function shortModelName(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return trimmed.split("/").at(-1) ?? trimmed;
}

function buildModelCatalogOptions(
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
        providerName: entry.displayName,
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

function extractRunAssistantReply(
  projection: OrchestrationV2ThreadProjection,
  runId: string,
): string {
  const itemTexts: string[] = [];
  for (const row of projection.visibleTurnItems) {
    if (row.item.type === "assistant_message" && row.item.runId === runId) {
      const trimmed = row.item.text.trim();
      if (trimmed.length > 0) {
        itemTexts.push(trimmed);
      }
    }
  }
  if (itemTexts.length > 0) {
    return itemTexts.join("\n\n");
  }
  const messageTexts: string[] = [];
  for (const message of projection.messages) {
    if (message.role === "assistant" && message.runId === runId) {
      const trimmed = message.text.trim();
      if (trimmed.length > 0) {
        messageTexts.push(trimmed);
      }
    }
  }
  return messageTexts.join("\n\n");
}

function waitForParticipantTurnOutcome(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly userMessageId: MessageId;
  readonly signal: AbortSignal;
  readonly locale: UiLocale;
  readonly onStreamText: (text: string) => void;
  readonly onRunId: (runId: string) => void;
}): Promise<TurnWaitResult> {
  if (input.signal.aborted) {
    return Promise.resolve({ outcome: "aborted", text: "" });
  }

  const stateAtom = environmentThreadStateAtom(input.environmentId, input.threadId);
  const connectedAtom = environmentSummaries.connectedEnvironmentIdsAtom;
  const threadRef = scopeThreadRef(input.environmentId, input.threadId);

  return new Promise<TurnWaitResult>((resolve) => {
    let settled = false;
    let latestText = "";
    let trackedRunId: string | undefined;
    let unsubscribeThread: (() => void) | null = null;
    let unsubscribeConnected: (() => void) | null = null;
    let unsubscribeThreadWhenReady = false;
    let unsubscribeConnectedWhenReady = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: TurnWaitResult) => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      input.signal.removeEventListener("abort", handleAbort);
      if (unsubscribeThread === null) {
        unsubscribeThreadWhenReady = true;
      } else {
        unsubscribeThread();
      }
      if (unsubscribeConnected === null) {
        unsubscribeConnectedWhenReady = true;
      } else {
        unsubscribeConnected();
      }
      resolve(result);
    };

    const handleAbort = () => {
      finish({
        outcome: "aborted",
        text: latestText,
        ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
      });
    };

    const inspectConnected = (connectedIds: ReadonlyArray<EnvironmentId>) => {
      if (settled) return;
      if (!connectedIds.includes(input.environmentId)) {
        finish({
          outcome: "error",
          text: latestText,
          ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
          error: formatTurnGuardNotice("offline", input.locale),
          reason: "offline",
        });
      }
    };

    const inspect = (asyncState: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => {
      if (settled) return;
      if (!AsyncResult.isSuccess(asyncState)) return;
      const threadState = asyncState.value;

      if (threadState.status === "deleted") {
        finish({
          outcome: "error",
          text: latestText,
          error: orchestratorRoomsText("System member deleted error"),
        });
        return;
      }

      const projection = Option.getOrNull(threadState.data);
      if (!projection) return;

      const matchedRun = projection.runs.find(
        (candidate) => candidate.userMessageId === input.userMessageId,
      );
      if (!matchedRun) return;

      if (trackedRunId !== matchedRun.id) {
        trackedRunId = matchedRun.id;
        input.onRunId(matchedRun.id);
      }

      const replyText = extractRunAssistantReply(projection, matchedRun.id);
      if (replyText.length > 0 && replyText !== latestText) {
        latestText = replyText;
        input.onStreamText(replyText);
      }

      if (matchedRun.status === "completed") {
        finish({
          outcome: "done",
          text: latestText,
          runId: matchedRun.id,
        });
        return;
      }

      if (matchedRun.status === "failed") {
        const shell = readThreadShell(threadRef);
        const sessionError =
          projection.providerSessions.findLast((session) => session.lastError !== null)
            ?.lastError ?? undefined;
        finish({
          outcome: "error",
          text: latestText,
          runId: matchedRun.id,
          error:
            shell?.runtime?.lastError ??
            sessionError ??
            orchestratorRoomsText("System run failed fallback"),
        });
        return;
      }

      if (
        matchedRun.status === "interrupted" ||
        matchedRun.status === "cancelled" ||
        matchedRun.status === "rolled_back"
      ) {
        finish({
          outcome: "aborted",
          text: latestText,
          runId: matchedRun.id,
        });
      }
    };

    timeoutId = setTimeout(() => {
      finish({
        outcome: "error",
        text: latestText,
        ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
        error: formatTurnGuardNotice("timeout", input.locale),
        reason: "timeout",
      });
    }, TURN_WAIT_TIMEOUT_MS);

    input.signal.addEventListener("abort", handleAbort, { once: true });
    unsubscribeConnected = appAtomRegistry.subscribe(connectedAtom, inspectConnected);
    if (unsubscribeConnectedWhenReady) {
      unsubscribeConnected();
      return;
    }
    inspectConnected(appAtomRegistry.get(connectedAtom));
    if (settled) return;

    unsubscribeThread = appAtomRegistry.subscribe(stateAtom, inspect);
    if (unsubscribeThreadWhenReady) {
      unsubscribeThread();
      return;
    }
    inspect(appAtomRegistry.get(stateAtom));
  });
}

function statusBadgeMeta(status: GroupRoomMessageStatus): {
  readonly variant: "secondary" | "info" | "success" | "error" | "warning";
  readonly labelKey: OrchestratorRoomsCopyKey;
} {
  switch (status) {
    case "pending":
      return { variant: "secondary", labelKey: "Message status pending" };
    case "streaming":
      return { variant: "info", labelKey: "Message status streaming" };
    case "done":
      return { variant: "success", labelKey: "Message status done" };
    case "error":
      return { variant: "error", labelKey: "Message status error" };
    case "aborted":
      return { variant: "warning", labelKey: "Message status aborted" };
  }
}

function memberAvatarChar(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "?";
  return Array.from(trimmed)[0]!.toUpperCase();
}

export function GroupChatRoomsPage() {
  const { t, locale } = useOrchestratorRoomsText();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const roomsState = useGroupChatRoomsState();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigsByEnv = useAtomValue(environmentServerConfigsAtom);

  const startTurnCommand = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const [showParticipantsPanel, setShowParticipantsPanel] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 768,
  );
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [roomPendingDelete, setRoomPendingDelete] = useState<GroupChatRoom | null>(null);
  const [confirmClearMessages, setConfirmClearMessages] = useState(false);

  // Participant add / edit state
  const [editingParticipantId, setEditingParticipantId] = useState<string | null>(null);
  const [memberName, setMemberName] = useState("");
  const [memberHandle, setMemberHandle] = useState("");
  const [memberModelKey, setMemberModelKey] = useState("");
  const [memberRolePrompt, setMemberRolePrompt] = useState("");

  // Discussion composer & live execution state
  const [composerText, setComposerText] = useState("");
  const [runningRoomId, setRunningRoomId] = useState<string | null>(null);
  const [currentRound, setCurrentRound] = useState(0);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [liveReplyByMessageId, setLiveReplyByMessageId] = useState<
    Readonly<Record<string, string>>
  >({});

  const activeSessionRef = useRef<ActiveRoomRunSession | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort active round listeners and best-effort interrupt active member threads on unmount so background turns never run unattended.
  useEffect(() => {
    return () => {
      const session = activeSessionRef.current;
      if (session) {
        activeSessionRef.current = null;
        void stopRoomRuns(session.roomId, session);
        const latestRoom = getGroupRoomsSnapshot().rooms.find((room) => room.id === session.roomId);
        if (latestRoom) {
          for (const message of latestRoom.messages) {
            if (message.status === "pending" || message.status === "streaming") {
              updateGroupRoomMessage(session.roomId, message.id, { status: "aborted" });
            }
          }
        }
      }
    };
  }, []);

  const connectedSet = new Set<EnvironmentId>(connectedEnvironmentIds);
  const liveProjects = projects.filter((project) => project.archivedAt == null);
  const projectByKey = new Map<string, EnvironmentProject>();
  for (const project of projects) {
    projectByKey.set(`${project.environmentId}:${project.id}`, project);
  }
  const threadShellByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of threads) {
    if (thread.deletedAt != null) continue;
    threadShellByKey.set(`${thread.environmentId}:${thread.id}`, thread);
  }

  const defaultProject =
    liveProjects.find((project) => connectedSet.has(project.environmentId)) ??
    liveProjects[0] ??
    null;

  const activeRoom =
    roomsState.rooms.find((room) => room.id === roomsState.activeRoomId) ??
    roomsState.rooms[0] ??
    null;

  const activeProject =
    activeRoom && activeRoom.projectKey.length > 0
      ? (projectByKey.get(activeRoom.projectKey) ?? null)
      : null;
  const activeEnvironmentId = activeProject?.environmentId ?? null;
  const activeEnvironmentOnline =
    activeEnvironmentId !== null && connectedSet.has(activeEnvironmentId);
  const activeEnvironmentOperable =
    activeEnvironmentId !== null &&
    readEnvironmentScope(activeEnvironmentId, AuthOrchestrationOperateScope);
  const activeServerConfig =
    activeEnvironmentId !== null ? serverConfigsByEnv.get(activeEnvironmentId) : undefined;
  const modelCatalog = buildModelCatalogOptions(activeProject, activeServerConfig);
  const effectiveSelectedModelKey =
    memberModelKey.length > 0 && modelCatalog.some((option) => option.key === memberModelKey)
      ? memberModelKey
      : (modelCatalog[0]?.key ?? "");

  const isActiveRoomRunning = activeRoom !== null && runningRoomId === activeRoom.id;
  const anyMemberThreadRunning =
    activeRoom !== null &&
    collectRunningGroupRoomThreads(activeRoom, (ref) =>
      isRunningThread(threadShellByKey.get(scopedThreadKey(ref))),
    ).size > 0;

  const openThreadPrimary = (environmentId: EnvironmentId, threadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  const openThreadSplit = (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    title?: string | undefined,
  ) => {
    dispatchOpenInSplitEvent({ environmentId, threadId, title });
    const mainHref = getMainAppHref();
    if (mainHref !== null && mainHref !== "/") {
      void navigateToMainApp();
      return;
    }
    openThreadPrimary(environmentId, threadId);
  };

  const resetMemberForm = () => {
    setEditingParticipantId(null);
    setMemberName("");
    setMemberHandle("");
    setMemberModelKey("");
    setMemberRolePrompt("");
  };

  const handleCreateRoom = () => {
    const project = defaultProject;
    const projectKey = project ? `${project.environmentId}:${project.id}` : "";
    const catalog = project
      ? buildModelCatalogOptions(project, serverConfigsByEnv.get(project.environmentId))
      : [];
    const initialMembers = suggestInitialParticipants(catalog);
    const created = createGroupRoom({
      name: t("Default room name", { index: roomsState.rooms.length + 1 }),
      projectKey,
      mode: "parallel",
      maxRounds: GROUP_ROOM_DEFAULT_ROUNDS,
      participants: initialMembers,
    });
    if (created) {
      setShowParticipantsPanel(true);
      resetMemberForm();
    }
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

  const handleConfirmDeleteRoom = () => {
    if (!roomPendingDelete) return;
    const session = activeSessionRef.current;
    void stopRoomRuns(roomPendingDelete.id, session);
    if (session?.roomId === roomPendingDelete.id) {
      activeSessionRef.current = null;
      setRunningRoomId(null);
    }
    deleteGroupRoom(roomPendingDelete.id);
    setRoomPendingDelete(null);
    resetMemberForm();
  };

  const handleSelectModelForMember = (nextKey: string) => {
    setMemberModelKey(nextKey);
    const matched = modelCatalog.find((option) => option.key === nextKey);
    if (!matched) return;
    if (memberName.trim().length === 0) {
      setMemberName(matched.providerName);
    }
    if (memberHandle.trim().length === 0) {
      setMemberHandle(normalizeParticipantHandle(matched.providerName, matched.model));
    }
  };

  const handleStartEditParticipant = (member: GroupRoomParticipant) => {
    setEditingParticipantId(member.id);
    setMemberName(member.name);
    setMemberHandle(member.handle);
    setMemberModelKey(`${member.providerInstanceId}::${member.model}`);
    setMemberRolePrompt(member.rolePrompt);
  };

  const handleSubmitParticipant = () => {
    if (!activeRoom) return;
    const picked = modelCatalog.find((option) => option.key === effectiveSelectedModelKey);
    if (!picked) {
      toastManager.add({
        type: "warning",
        title: t("No models available in environment"),
      });
      return;
    }
    const finalName = memberName.trim() || picked.providerName;
    const finalHandle = normalizeParticipantHandle(memberHandle, finalName);

    if (editingParticipantId !== null) {
      const updated = updateGroupRoomParticipant(activeRoom.id, editingParticipantId, {
        name: finalName,
        handle: finalHandle,
        providerInstanceId: picked.providerInstanceId,
        model: picked.model,
        rolePrompt: memberRolePrompt,
      });
      if (updated) {
        toastManager.add({
          type: "success",
          title: t("Participant updated toast"),
          description: updated.name,
        });
        resetMemberForm();
      }
      return;
    }

    if (activeRoom.participants.length >= GROUP_ROOM_MAX_PARTICIPANTS) {
      toastManager.add({
        type: "warning",
        title: t("Max participants reached"),
      });
      return;
    }

    const added = addGroupRoomParticipant(activeRoom.id, {
      name: finalName,
      handle: finalHandle,
      providerInstanceId: picked.providerInstanceId,
      model: picked.model,
      rolePrompt: memberRolePrompt,
    });
    if (added) {
      toastManager.add({
        type: "success",
        title: t("Participant added toast"),
        description: added.name,
      });
      resetMemberForm();
    }
  };

  const handleRemoveParticipant = (member: GroupRoomParticipant) => {
    if (!activeRoom) return;
    if (removeGroupRoomParticipant(activeRoom.id, member.id)) {
      if (editingParticipantId === member.id) {
        resetMemberForm();
      }
      toastManager.add({
        type: "info",
        title: t("Participant removed toast"),
        description: member.name,
      });
    }
  };

  const handleInsertMention = (token: string) => {
    setComposerText((prev) => {
      const needsSpace = prev.length > 0 && !/\s$/.test(prev);
      return `${prev}${needsSpace ? " " : ""}@${token} `;
    });
  };

  const handleStopAll = async () => {
    if (!activeRoom || stoppingAll) return;
    setStoppingAll(true);

    await stopRoomRuns(activeRoom.id, activeSessionRef.current);

    const latestRoom = getGroupRoomsSnapshot().rooms.find((room) => room.id === activeRoom.id);
    if (latestRoom) {
      for (const message of latestRoom.messages) {
        if (message.status === "pending" || message.status === "streaming") {
          updateGroupRoomMessage(activeRoom.id, message.id, {
            status: "aborted",
            text: liveReplyByMessageId[message.id] ?? message.text,
          });
        }
      }
      appendGroupRoomMessage(activeRoom.id, {
        role: "system",
        authorName: t("System label"),
        text: t("System aborted notice"),
        round: currentRound,
        status: "aborted",
      });
    }

    setStoppingAll(false);
    toastManager.add({
      type: "info",
      title: t("Stopped all toast"),
    });
  };

  const runSingleParticipantTurn = async (params: {
    readonly session: ActiveRoomRunSession;
    readonly roomId: string;
    readonly roomSnapshot: Pick<GroupChatRoom, "name" | "mode" | "maxRounds" | "participants">;
    readonly project: EnvironmentProject;
    readonly participant: GroupRoomParticipant;
    readonly userMessage: string;
    readonly roundNumber: number;
    readonly recentTranscript: readonly GroupRoomMessage[];
  }): Promise<GroupRoomMessage | null> => {
    const {
      session,
      roomId,
      roomSnapshot,
      project,
      participant,
      userMessage,
      roundNumber,
      recentTranscript,
    } = params;
    if (session.aborted) return null;

    const environmentId = project.environmentId;
    const prompt = buildRoomTurnPrompt({
      room: roomSnapshot,
      participant,
      userMessage,
      recentTranscript,
      round: roundNumber,
      locale,
    });

    const existingBinding = participant.threadRef;
    const existingShell =
      existingBinding && existingBinding.environmentId === environmentId
        ? readThreadShell(
            scopeThreadRef(
              existingBinding.environmentId as EnvironmentId,
              existingBinding.threadId as ThreadId,
            ),
          )
        : null;
    // Only reuse a thread that still belongs to the room's current project.
    const reusableRef =
      existingBinding && existingShell !== null && existingShell.projectId === project.id
        ? scopeThreadRef(
            existingBinding.environmentId as EnvironmentId,
            existingBinding.threadId as ThreadId,
          )
        : null;

    const targetThreadId: ThreadId = reusableRef ? reusableRef.threadId : newThreadId();
    const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
    const threadMapKey = scopedThreadKey(targetThreadRef);
    session.activeThreads.set(threadMapKey, targetThreadRef);

    const placeholder = appendGroupRoomMessage(roomId, {
      role: "assistant",
      participantId: participant.id,
      authorName: participant.name,
      handle: participant.handle,
      model: participant.model,
      text: "",
      round: roundNumber,
      status: "streaming",
      threadRef: targetThreadRef,
    });
    if (!placeholder) {
      session.activeThreads.delete(threadMapKey);
      return null;
    }

    const serverConfig = serverConfigsByEnv.get(environmentId);
    const projectSettings = resolveProjectSettings(
      serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
      project.id,
      project,
    );
    const runtimeMode = projectSettings.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE;
    const modelSelection: ModelSelection = {
      instanceId: participant.providerInstanceId as ProviderInstanceId,
      model: participant.model,
    };
    const userMessageId = newMessageId();
    const createdAt = new Date().toISOString();

    const startResult = await startTurnCommand({
      environmentId,
      input: {
        threadId: targetThreadId,
        message: {
          messageId: userMessageId,
          role: "user",
          text: prompt,
          attachments: [],
        },
        modelSelection,
        titleSeed: `[${roomSnapshot.name}] ${participant.name}`,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        ...(reusableRef === null
          ? {
              bootstrap: {
                createThread: {
                  projectId: project.id,
                  title: `[${roomSnapshot.name}] ${participant.name}`,
                  modelSelection,
                  runtimeMode,
                  interactionMode: DEFAULT_INTERACTION_MODE,
                  branch: null,
                  worktreePath: null,
                  createdAt,
                },
              },
            }
          : {}),
        createdAt,
      },
    });

    if (startResult._tag === "Failure") {
      session.activeThreads.delete(threadMapKey);
      if (session.aborted || session.abortController.signal.aborted) {
        return updateGroupRoomMessage(roomId, placeholder.id, {
          status: "aborted",
        });
      }
      const error = squashAtomCommandFailure(startResult);
      const errorText = error instanceof Error ? error.message : t("System run failed fallback");
      return updateGroupRoomMessage(roomId, placeholder.id, {
        status: "error",
        error: errorText,
      });
    }

    if (reusableRef === null) {
      bindGroupRoomParticipantThread(roomId, participant.id, targetThreadRef);
    }

    // The first interrupt may have arrived before the server created the turn.
    if (session.aborted || session.abortController.signal.aborted) {
      session.activeThreads.delete(threadMapKey);
      await interruptParticipantThreadBestEffort(targetThreadRef);
      return updateGroupRoomMessage(roomId, placeholder.id, {
        status: "aborted",
      });
    }

    let capturedRunId: string | undefined;
    const waitResult = await waitForParticipantTurnOutcome({
      environmentId,
      threadId: targetThreadId,
      userMessageId,
      signal: session.abortController.signal,
      locale,
      onRunId: (runId) => {
        capturedRunId = runId;
      },
      onStreamText: (text) => {
        setLiveReplyByMessageId((prev) =>
          prev[placeholder.id] === text ? prev : { ...prev, [placeholder.id]: text },
        );
      },
    });

    session.activeThreads.delete(threadMapKey);
    setLiveReplyByMessageId((prev) => {
      if (!(placeholder.id in prev)) return prev;
      const next = { ...prev };
      delete next[placeholder.id];
      return next;
    });

    if (waitResult.reason === "timeout") {
      void interruptParticipantThreadBestEffort(targetThreadRef);
      appendGroupRoomMessage(roomId, {
        role: "system",
        authorName: t("System label"),
        text: formatTurnGuardNotice("timeout", locale, participant.name),
        round: roundNumber,
        status: "error",
      });
    } else if (waitResult.reason === "offline") {
      session.aborted = true;
      session.abortController.abort();
      if (!session.offlineNotified) {
        session.offlineNotified = true;
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: t("System label"),
          text: formatTurnGuardNotice("offline", locale),
          round: roundNumber,
          status: "error",
        });
      }
    }

    const finalText =
      waitResult.text.trim().length > 0
        ? waitResult.text.trim()
        : waitResult.outcome === "done"
          ? t("Empty reply fallback")
          : "";

    return updateGroupRoomMessage(roomId, placeholder.id, {
      text: finalText,
      status: waitResult.outcome,
      ...(waitResult.error ? { error: waitResult.error } : {}),
      ...((waitResult.runId ?? capturedRunId)
        ? { sourceRunId: waitResult.runId ?? capturedRunId }
        : {}),
    });
  };

  const handleSendRoomMessage = async () => {
    if (!activeRoom || runningRoomId !== null) return;
    const trimmed = composerText.trim();
    if (trimmed.length === 0) return;

    if (activeRoom.participants.length === 0) {
      toastManager.add({
        type: "warning",
        title: t("At least one participant required"),
      });
      return;
    }

    const parsedProject = parseRoomProjectKey(activeRoom.projectKey);
    const project = parsedProject ? (projectByKey.get(activeRoom.projectKey) ?? null) : null;
    if (!project) {
      toastManager.add({
        type: "warning",
        title: t("Room project required"),
      });
      return;
    }
    if (!connectedSet.has(project.environmentId)) {
      toastManager.add({
        type: "warning",
        title: t("Send failed offline"),
      });
      return;
    }
    if (!readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add({
        type: "warning",
        title: t("Room no operate scope"),
      });
      return;
    }

    const targetParticipants = resolveMentionedParticipants(trimmed, activeRoom.participants);
    if (targetParticipants.length === 0) return;

    setComposerText("");
    const userMsg = appendGroupRoomMessage(activeRoom.id, {
      role: "user",
      authorName: t("You label"),
      text: trimmed,
      round: 0,
      status: "done",
    });

    const effectiveMaxRounds = clampGroupRoomMaxRounds(activeRoom.maxRounds);
    const session: ActiveRoomRunSession = {
      roomId: activeRoom.id,
      aborted: false,
      offlineNotified: false,
      abortController: new AbortController(),
      activeThreads: new Map(),
    };
    activeSessionRef.current = session;
    setRunningRoomId(activeRoom.id);
    setCurrentRound(0);

    const transcript: GroupRoomMessage[] = [...activeRoom.messages, ...(userMsg ? [userMsg] : [])];

    let completedRounds = 0;

    while (
      canAdvanceGroupRoomRound({
        currentRound: completedRounds,
        maxRounds: effectiveMaxRounds,
        aborted: session.aborted,
      })
    ) {
      const roundNumber = completedRounds + 1;
      setCurrentRound(roundNumber);

      // Refresh participant bindings so subsequent rounds reuse threads created in round 1.
      const latestRoom =
        getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === activeRoom.id) ??
        activeRoom;
      const activeParticipants = targetParticipants
        .map(
          (target) => latestRoom.participants.find((member) => member.id === target.id) ?? target,
        )
        .filter((member): member is GroupRoomParticipant => member !== undefined);

      if (latestRoom.mode === "parallel") {
        const roundBaselineTranscript = [...transcript];
        const results = await Promise.all(
          activeParticipants.map((participant) =>
            runSingleParticipantTurn({
              session,
              roomId: latestRoom.id,
              roomSnapshot: latestRoom,
              project,
              participant,
              userMessage: trimmed,
              roundNumber,
              recentTranscript: roundBaselineTranscript,
            }),
          ),
        );
        for (const reply of results) {
          if (reply) transcript.push(reply);
        }
      } else {
        for (const participant of activeParticipants) {
          if (
            session.aborted ||
            !canAdvanceGroupRoomRound({
              currentRound: completedRounds,
              maxRounds: effectiveMaxRounds,
              aborted: session.aborted,
            })
          ) {
            break;
          }
          const reply = await runSingleParticipantTurn({
            session,
            roomId: latestRoom.id,
            roomSnapshot: latestRoom,
            project,
            participant,
            userMessage: trimmed,
            roundNumber,
            recentTranscript: [...transcript],
          });
          if (reply) {
            transcript.push(reply);
          }
        }
      }

      completedRounds = roundNumber;
      if (session.aborted) break;
      // Avoid a single targeted model talking to itself across extra rounds.
      if (activeParticipants.length < 2) break;
    }

    if (
      !session.aborted &&
      completedRounds >= effectiveMaxRounds &&
      targetParticipants.length >= 2
    ) {
      appendGroupRoomMessage(activeRoom.id, {
        role: "system",
        authorName: t("System label"),
        text: t("System budget finished notice", { max: effectiveMaxRounds }),
        round: completedRounds,
        status: "done",
      });
    }

    if (activeSessionRef.current === session) {
      activeSessionRef.current = null;
      setRunningRoomId(null);
    }
  };

  const effectiveMaxRounds = activeRoom
    ? clampGroupRoomMaxRounds(activeRoom.maxRounds)
    : GROUP_ROOM_DEFAULT_ROUNDS;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* Page header */}
        <WorkspacePageHeader
          electron={isElectron}
          showQuota={false}
          className="gap-2 border-b sm:gap-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
            <h1 className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-foreground">
              <MessagesSquareIcon aria-hidden className="size-4 shrink-0 text-primary" />
              <span className="truncate">{t("Group chat rooms")}</span>
            </h1>
            {activeRoom ? (
              <span className="hidden shrink-0 sm:inline-flex">
                <Badge size="sm" variant={isActiveRoomRunning ? "info" : "secondary"}>
                  {t("Round counter", {
                    current: isActiveRoomRunning
                      ? Math.max(1, currentRound)
                      : Math.min(effectiveMaxRounds, currentRound),
                    max: effectiveMaxRounds,
                  })}
                </Badge>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
            {activeRoom ? (
              <Button
                size="xs"
                variant={isActiveRoomRunning || anyMemberThreadRunning ? "destructive" : "outline"}
                disabled={stoppingAll || (!isActiveRoomRunning && !anyMemberThreadRunning)}
                onClick={() => void handleStopAll()}
              >
                <OctagonXIcon aria-hidden />
                <span>{stoppingAll ? t("Stopping all") : t("Stop all")}</span>
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => void navigate({ href: "/orchestrator" })}
            >
              <CompassIcon aria-hidden />
              <span className="hidden sm:inline">{t("Master orchestrator")}</span>
            </Button>
          </div>
        </WorkspacePageHeader>

        {/* Main 2-column body */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Left rooms list */}
          <aside
            aria-label={t("Rooms sidebar title")}
            className="flex min-w-0 shrink-0 flex-col border-b border-border/70 bg-card/45 md:w-64 md:border-r md:border-b-0"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2 md:py-2.5">
              <span className="text-xs font-semibold text-foreground">
                {t("Rooms sidebar title")}
              </span>
              <Button size="xs" variant="outline" onClick={handleCreateRoom}>
                <PlusIcon aria-hidden />
                <span>{t("New room")}</span>
              </Button>
            </div>

            {roomsState.rooms.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-4 text-center md:py-6">
                <p className="text-xs font-medium text-foreground">{t("No rooms yet")}</p>
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  {t("No rooms hint")}
                </p>
              </div>
            ) : (
              <ul className="flex flex-row gap-1.5 overflow-x-auto p-2 [-webkit-overflow-scrolling:touch] md:flex-1 md:flex-col md:overflow-x-hidden md:overflow-y-auto">
                {roomsState.rooms.map((room) => {
                  const selected = activeRoom?.id === room.id;
                  const isRenaming = renamingRoomId === room.id;
                  const roomProject = projectByKey.get(room.projectKey);
                  return (
                    <li
                      key={room.id}
                      className={cn(
                        "group flex min-w-48 max-w-60 shrink-0 items-start gap-1 rounded-lg border px-2 py-2 transition-colors md:w-full md:min-w-0 md:max-w-none",
                        selected
                          ? "border-border bg-accent/70 text-foreground"
                          : "border-transparent text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                      )}
                    >
                      {isRenaming ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1">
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
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveGroupRoom(room.id);
                              resetMemberForm();
                            }}
                            className="min-w-0 flex-1 cursor-pointer text-left outline-none focus-visible:underline"
                          >
                            <span className="block truncate text-xs font-semibold text-foreground">
                              {room.name}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                              <span>
                                {room.mode === "parallel"
                                  ? t("Mode parallel")
                                  : t("Mode turn-based")}
                              </span>
                              <span>·</span>
                              <span>
                                {t("Participants count", { count: room.participants.length })}
                              </span>
                              {roomProject ? (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{roomProject.title}</span>
                                </>
                              ) : null}
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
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
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* Right active room workspace */}
          {activeRoom === null ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex size-11 items-center justify-center rounded-xl border border-border/70 bg-card/70 text-primary">
                <MessagesSquareIcon aria-hidden className="size-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-foreground">{t("No rooms yet")}</h2>
                <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                  {t("No rooms hint")}
                </p>
              </div>
              <Button size="sm" variant="default" onClick={handleCreateRoom}>
                <PlusIcon aria-hidden />
                <span>{t("Create first room")}</span>
              </Button>
            </div>
          ) : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {/* Room toolbar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card/35 px-3 py-2 sm:px-4 sm:py-2.5">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="max-w-44 truncate text-sm font-semibold text-foreground sm:max-w-48">
                      {activeRoom.name}
                    </span>
                    <span className="inline-flex shrink-0 sm:hidden">
                      <Badge size="sm" variant={isActiveRoomRunning ? "info" : "secondary"}>
                        {t("Round counter", {
                          current: isActiveRoomRunning
                            ? Math.max(1, currentRound)
                            : Math.min(effectiveMaxRounds, currentRound),
                          max: effectiveMaxRounds,
                        })}
                      </Badge>
                    </span>
                  </div>

                  {/* Project selector */}
                  <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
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

                  {/* Mode switch */}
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
                                "min-h-7 min-w-0 cursor-pointer rounded-md px-2 py-1 text-2xs font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60 sm:min-h-0",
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

                  {/* Round budget selector (1-6, default 2) */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="text-2xs whitespace-nowrap text-muted-foreground">
                      {t("Round budget")}
                    </span>
                    <div className="w-24 shrink-0">
                      <Select
                        value={String(effectiveMaxRounds)}
                        onValueChange={(value) => {
                          const parsed = Number(value);
                          if (
                            Number.isFinite(parsed) &&
                            parsed >= GROUP_ROOM_MIN_ROUNDS &&
                            parsed <= GROUP_ROOM_MAX_ROUNDS
                          ) {
                            updateGroupRoom(activeRoom.id, { maxRounds: parsed });
                          }
                        }}
                        disabled={isActiveRoomRunning}
                      >
                        <SelectTrigger
                          size="compact"
                          className="w-full min-w-0"
                          aria-label={t("Round budget")}
                        >
                          <SelectValue>
                            {t("{count} rounds", { count: effectiveMaxRounds })}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {ROUND_BUDGET_OPTIONS.map((rounds) => (
                            <SelectItem key={rounds} value={String(rounds)}>
                              {t("{count} rounds", { count: rounds })}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="xs"
                    variant={showParticipantsPanel ? "secondary" : "outline"}
                    onClick={() => setShowParticipantsPanel((open) => !open)}
                  >
                    <UsersIcon aria-hidden />
                    <span>
                      {showParticipantsPanel
                        ? t("Hide participants")
                        : t("Participants count", { count: activeRoom.participants.length })}
                    </span>
                  </Button>
                  <SharedTooltipTrigger
                    label={t("Clear timeline")}
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={t("Clear timeline")}
                        disabled={activeRoom.messages.length === 0 || isActiveRoomRunning}
                        onClick={() => setConfirmClearMessages(true)}
                      >
                        <EraserIcon aria-hidden />
                      </Button>
                    }
                  />
                </div>
              </div>

              {/* Environment health notice */}
              {activeProject === null ? (
                <div className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground sm:px-4">
                  <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
                  <span>{t("Room project required")}</span>
                </div>
              ) : !activeEnvironmentOnline ? (
                <div className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground sm:px-4">
                  <WifiOffIcon aria-hidden className="size-3.5 shrink-0" />
                  <span>{t("Room environment offline")}</span>
                </div>
              ) : !activeEnvironmentOperable ? (
                <div className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground sm:px-4">
                  <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
                  <span>{t("Room no operate scope")}</span>
                </div>
              ) : null}

              {/* Participants collapsible drawer */}
              {showParticipantsPanel ? (
                <section
                  aria-label={t("Participants panel")}
                  className="flex max-h-[45dvh] shrink-0 flex-col gap-3 overflow-y-auto border-b border-border/60 bg-card/30 px-3 py-2.5 sm:px-4 sm:py-3 md:max-h-none md:overflow-visible"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {t("Participants panel")}
                      </span>
                      <Badge size="sm" variant="secondary">
                        {activeRoom.participants.length} / {GROUP_ROOM_MAX_PARTICIPANTS}
                      </Badge>
                    </div>
                    <span className="text-2xs text-muted-foreground">
                      {t("Participants limit hint")}
                    </span>
                  </div>

                  {activeRoom.participants.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {activeRoom.participants.map((member) => {
                        const boundShell = member.threadRef
                          ? (threadShellByKey.get(
                              `${member.threadRef.environmentId}:${member.threadRef.threadId}`,
                            ) ?? null)
                          : null;
                        const activeStatus = boundShell
                          ? classifyPersonalActiveThread(boundShell)
                          : null;
                        return (
                          <div
                            key={member.id}
                            className="flex min-w-0 flex-col justify-between gap-2 rounded-lg border border-border/60 bg-background/85 p-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  aria-hidden
                                  className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted/60 text-xs font-semibold text-foreground"
                                >
                                  {memberAvatarChar(member.name)}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-semibold text-foreground">
                                      {member.name}
                                    </span>
                                    <span className="truncate font-mono text-2xs text-muted-foreground">
                                      @{member.handle}
                                    </span>
                                  </div>
                                  <div className="truncate font-mono text-2xs text-muted-foreground">
                                    {shortModelName(member.model)}
                                  </div>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-0.5">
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
                              <p className="line-clamp-2 text-2xs text-muted-foreground">
                                {member.rolePrompt}
                              </p>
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

                              {member.threadRef ? (
                                <div className="flex shrink-0 items-center gap-0.5">
                                  <SharedTooltipTrigger
                                    label={t("Reset participant thread")}
                                    render={
                                      <Button
                                        size="icon-micro"
                                        variant="ghost-muted"
                                        aria-label={t("Reset participant thread")}
                                        disabled={isActiveRoomRunning}
                                        onClick={() =>
                                          bindGroupRoomParticipantThread(
                                            activeRoom.id,
                                            member.id,
                                            null,
                                          )
                                        }
                                      >
                                        <UnlinkIcon aria-hidden />
                                      </Button>
                                    }
                                  />
                                  <SharedTooltipTrigger
                                    label={t("Open source thread")}
                                    render={
                                      <Button
                                        size="icon-micro"
                                        variant="ghost-muted"
                                        aria-label={t("Open source thread")}
                                        onClick={() =>
                                          openThreadPrimary(
                                            member.threadRef!.environmentId as EnvironmentId,
                                            member.threadRef!.threadId as ThreadId,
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
                  ) : null}

                  {/* Add / Edit participant inline form */}
                  {editingParticipantId !== null ||
                  activeRoom.participants.length < GROUP_ROOM_MAX_PARTICIPANTS ? (
                    <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/75 p-2.5">
                      {modelCatalog.length === 0 ? (
                        <p className="text-2xs text-muted-foreground">
                          {t("No models available in environment")}
                        </p>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <div className="min-w-0">
                              <Select
                                value={effectiveSelectedModelKey}
                                onValueChange={(value) => {
                                  if (typeof value === "string") handleSelectModelForMember(value);
                                }}
                                disabled={isActiveRoomRunning}
                              >
                                <SelectTrigger
                                  size="compact"
                                  className="w-full min-w-0"
                                  aria-label={t("Select model")}
                                >
                                  <SelectValue>
                                    {modelCatalog.find(
                                      (option) => option.key === effectiveSelectedModelKey,
                                    )
                                      ? `${modelCatalog.find((option) => option.key === effectiveSelectedModelKey)!.providerName} · ${modelCatalog.find((option) => option.key === effectiveSelectedModelKey)!.modelName}`
                                      : t("Select model")}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectPopup>
                                  {modelCatalog.map((option) => (
                                    <SelectItem key={option.key} value={option.key}>
                                      {option.providerName} · {option.modelName}
                                    </SelectItem>
                                  ))}
                                </SelectPopup>
                              </Select>
                            </div>
                            <Input
                              size="compact"
                              value={memberName}
                              onChange={(event) => setMemberName(event.currentTarget.value)}
                              placeholder={t("Participant name placeholder")}
                              aria-label={t("Participant name")}
                              disabled={isActiveRoomRunning}
                            />
                            <Input
                              size="compact"
                              value={memberHandle}
                              onChange={(event) => setMemberHandle(event.currentTarget.value)}
                              placeholder={t("Participant handle placeholder")}
                              aria-label={t("Participant handle")}
                              disabled={isActiveRoomRunning}
                            />
                          </div>

                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <div className="min-w-0 flex-1">
                              <Input
                                size="compact"
                                value={memberRolePrompt}
                                onChange={(event) => setMemberRolePrompt(event.currentTarget.value)}
                                placeholder={t("Participant role prompt placeholder")}
                                aria-label={t("Participant role prompt")}
                                disabled={isActiveRoomRunning}
                              />
                            </div>
                            <div className="flex shrink-0 items-center justify-end gap-1.5">
                              {editingParticipantId !== null ? (
                                <Button size="xs" variant="ghost" onClick={resetMemberForm}>
                                  {t("Cancel")}
                                </Button>
                              ) : null}
                              <Button
                                size="xs"
                                variant="secondary"
                                disabled={
                                  isActiveRoomRunning || effectiveSelectedModelKey.length === 0
                                }
                                onClick={handleSubmitParticipant}
                              >
                                {editingParticipantId !== null ? (
                                  <CheckIcon aria-hidden />
                                ) : (
                                  <UserPlusIcon aria-hidden />
                                )}
                                <span>
                                  {editingParticipantId !== null ? t("Save") : t("Add participant")}
                                </span>
                              </Button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Unified room message timeline */}
              <div className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both px-3 py-3 sm:px-4 sm:py-4">
                {activeRoom.messages.length === 0 ? (
                  <div className="mx-auto flex max-w-md flex-col items-center gap-2 py-12 text-center">
                    <h3 className="text-sm font-semibold text-foreground">
                      {t("Timeline empty title")}
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t("Timeline empty hint")}
                    </p>
                  </div>
                ) : (
                  <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
                    {activeRoom.messages.map((message) => {
                      if (message.role === "system") {
                        return (
                          <div
                            key={message.id}
                            role="status"
                            className="mx-auto inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-3 py-1 text-center text-2xs text-muted-foreground"
                          >
                            <ShieldAlertIcon aria-hidden className="size-3 shrink-0" />
                            <span className="break-words">{message.text}</span>
                          </div>
                        );
                      }

                      if (message.role === "user") {
                        return (
                          <div key={message.id} className="flex justify-end">
                            <article className="max-w-[90%] min-w-0 rounded-xl border border-primary/25 bg-primary/10 px-3.5 py-2.5 text-foreground sm:max-w-2xl">
                              <div className="mb-1 flex items-center justify-between gap-3 text-2xs text-muted-foreground">
                                <span className="font-semibold text-foreground">
                                  {message.authorName || t("You label")}
                                </span>
                              </div>
                              <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed">
                                {message.text}
                              </p>
                            </article>
                          </div>
                        );
                      }

                      const badge = statusBadgeMeta(message.status);
                      const displayedText = liveReplyByMessageId[message.id] ?? message.text;
                      return (
                        <article
                          key={message.id}
                          className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/70 bg-card/85 p-3 sm:p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                aria-hidden
                                className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted/60 text-xs font-semibold text-foreground"
                              >
                                {memberAvatarChar(message.authorName)}
                              </span>
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-foreground">
                                  {message.authorName}
                                </span>
                                {message.handle ? (
                                  <span className="font-mono text-2xs text-muted-foreground">
                                    @{message.handle}
                                  </span>
                                ) : null}
                                {message.model ? (
                                  <span className="rounded-sm border border-border/60 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                                    {shortModelName(message.model)}
                                  </span>
                                ) : null}
                                {message.round > 0 ? (
                                  <Badge size="sm" variant="outline">
                                    {t("Round badge", { round: message.round })}
                                  </Badge>
                                ) : null}
                                <Badge size="sm" variant={badge.variant}>
                                  {t(badge.labelKey)}
                                </Badge>
                              </div>
                            </div>

                            {message.threadRef ? (
                              <div className="flex shrink-0 items-center gap-1">
                                <span className="hidden md:inline-flex">
                                  <SharedTooltipTrigger
                                    label={t("Open in split")}
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost-muted"
                                        aria-label={t("Open in split")}
                                        onClick={() =>
                                          openThreadSplit(
                                            message.threadRef!.environmentId as EnvironmentId,
                                            message.threadRef!.threadId as ThreadId,
                                            `[${activeRoom.name}] ${message.authorName}`,
                                          )
                                        }
                                      >
                                        <Columns2Icon aria-hidden />
                                      </Button>
                                    }
                                  />
                                </span>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() =>
                                    openThreadPrimary(
                                      message.threadRef!.environmentId as EnvironmentId,
                                      message.threadRef!.threadId as ThreadId,
                                    )
                                  }
                                >
                                  <span>{t("Open source thread")}</span>
                                  <ArrowUpRightIcon aria-hidden />
                                </Button>
                              </div>
                            ) : null}
                          </div>

                          {displayedText.length > 0 ? (
                            <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-foreground">
                              {displayedText}
                            </p>
                          ) : message.status === "streaming" || message.status === "pending" ? (
                            <p className="text-2xs text-muted-foreground">{t(badge.labelKey)}…</p>
                          ) : null}

                          {message.error ? (
                            <p className="break-words rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-2xs text-destructive">
                              {message.error}
                            </p>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>

              <Separator />

              {/* Room composer footer */}
              <div className="shrink-0 bg-card/40 pb-safe sm:pb-0">
                <div className="flex flex-col gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible sm:pb-0">
                    <span className="shrink-0 whitespace-nowrap text-2xs text-muted-foreground">
                      {t("Mention quick insert")}
                    </span>
                    <button
                      type="button"
                      disabled={isActiveRoomRunning}
                      onClick={() => handleInsertMention("all")}
                      className="min-h-7 min-w-0 shrink-0 cursor-pointer rounded-md border border-border/70 bg-background/80 px-2 py-0.5 text-2xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent disabled:opacity-60 sm:min-h-0"
                    >
                      {t("Mention all")}
                    </button>
                    {activeRoom.participants.map((member) => (
                      <button
                        key={member.id}
                        type="button"
                        disabled={isActiveRoomRunning}
                        onClick={() => handleInsertMention(member.handle)}
                        className="min-h-7 min-w-0 shrink-0 cursor-pointer rounded-md border border-border/70 bg-background/80 px-2 py-0.5 font-mono text-2xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60 sm:min-h-0"
                      >
                        @{member.handle}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <Textarea
                        size="sm"
                        rows={2}
                        value={composerText}
                        disabled={isActiveRoomRunning}
                        onChange={(event) => setComposerText(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                            event.preventDefault();
                            void handleSendRoomMessage();
                          }
                        }}
                        placeholder={t("Room input placeholder")}
                        aria-label={t("Room input placeholder")}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={
                        isActiveRoomRunning ||
                        composerText.trim().length === 0 ||
                        activeRoom.participants.length === 0 ||
                        !activeEnvironmentOnline ||
                        !activeEnvironmentOperable
                      }
                      onClick={() => void handleSendRoomMessage()}
                    >
                      <SendIcon aria-hidden />
                      <span>
                        {isActiveRoomRunning ? t("Discussion running") : t("Send message")}
                      </span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Delete room confirmation dialog */}
      <AlertDialog
        open={roomPendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setRoomPendingDelete(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Delete room confirm title", { name: roomPendingDelete?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("Delete room confirm description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline">{t("Cancel")}</Button>} />
            <Button variant="destructive" onClick={handleConfirmDeleteRoom}>
              {t("Confirm delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      {/* Clear timeline confirmation dialog */}
      <AlertDialog open={confirmClearMessages} onOpenChange={setConfirmClearMessages}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Clear timeline confirm title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Clear timeline confirm description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline">{t("Cancel")}</Button>} />
            <Button
              variant="destructive"
              onClick={() => {
                if (activeRoom) clearGroupRoomMessages(activeRoom.id);
                setConfirmClearMessages(false);
              }}
            >
              {t("Clear timeline")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SidebarInset>
  );
}
