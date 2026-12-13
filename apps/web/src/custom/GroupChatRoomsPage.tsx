import { preferredMac } from "@t3tools/contracts";
import { GroupRoomRuntimePanel } from "./GroupRoomRuntimePanel";
import { BotGroupApprovalDock } from "./BotGroupApprovalDock";
import { BotGroupMemberAvatar } from "./BotGroupFaceCluster";
import { BotGroupItemsPanel } from "./BotGroupItemsPanel";
import { useGroupBotCatalog } from "./botGroupClient";
import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type EnvironmentId,
  type ThreadId,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ArrowDownIcon, PlusIcon, ShieldAlertIcon, WifiOffIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { Button } from "../components/ui/button";
import { Separator } from "../components/ui/separator";
import { SidebarInset } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn } from "../lib/utils";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { buildThreadRouteParams } from "../threadRoutes";
import { appendComposerSnippet, registerActiveComposerTarget } from "./activeComposerRegistry";
import {
  continueGroupRoomRun,
  isGroupRoomThreadRunning,
  reconcileGroupRoomAfterReload,
  resetIdleGroupRoomRun,
  retryGroupRoomMessage,
  startGroupRoomRun,
  stopGroupRoomRun,
  summarizeGroupRoom,
  useGroupRoomRunSnapshot,
} from "./groupRoomRunManager";
import { collectRunningGroupRoomThreads } from "./groupRoomRuns";
import { useGroupRoomsServerSync } from "./groupRoomsSyncClient";
import {
  buildModelCatalogOptions,
  createDefaultGroupRoom,
  GroupRoomDeleteDialog,
} from "./GroupRoomsSidebarList";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  appendGroupRoomMessage,
  clampGroupRoomMaxRounds,
  clearGroupRoomMessages,
  clearGroupRoomsStorageError,
  getGroupRoomsSnapshot,
  GROUP_ROOM_DEFAULT_ROUNDS,
  parseRoomProjectKey,
  resolveMentionedParticipants,
  useGroupChatRoomsState,
  useGroupRoomParticipantsPanelOpen,
  useGroupRoomsStorageError,
  type GroupChatRoom,
  type GroupRoomMessageAttachment,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import { dispatchOpenInSplitEvent } from "./panoramicDashboard.logic";
import { GroupRoomTimeline } from "./GroupRoomTimeline";
import { buildDiscussionMetaMap, copyTextToClipboard } from "./groupRoomPageLogic";
import {
  type RoomComposerDraft,
  type RoomDraftImageFile,
  EMPTY_COMPOSER_DRAFT,
  prepareDraftImageFiles,
  prepareUploadAndTimelineAttachments,
} from "./groupRoomAttachments";
import { GroupChatRoomsComposer } from "./GroupChatRoomsComposer";
import { GroupChatRoomsParticipants } from "./GroupChatRoomsParticipants";
import { useGroupChatRoomsParticipantForm } from "./GroupChatRoomsParticipantForm";
import { GroupChatRoomsTopBar } from "./GroupChatRoomsTopBar";

const SCROLL_PIN_THRESHOLD_PX = 48;

export function GroupChatRoomsPage() {
  return <GroupChatRoomsContent />;
}

function GroupChatRoomsContent() {
  const { t, locale } = useOrchestratorRoomsText();
  const navigate = useNavigate();
  const { handleNewThread } = useHandleNewThread();
  const navigateToMainApp = useNavigateToMainApp();
  const roomsState = useGroupChatRoomsState();
  const showParticipantsPanel = useGroupRoomParticipantsPanelOpen();
  const storageError = useGroupRoomsStorageError();
  const activeRoomRun = useGroupRoomRunSnapshot(roomsState.activeRoomId);
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigsByEnv = useAtomValue(environmentServerConfigsAtom);

  const [roomPendingDelete, setRoomPendingDelete] = useState<GroupChatRoom | null>(null);
  const [itemsRoomId, setItemsRoomId] = useState<string | null>(null);
  const [confirmClearMessages, setConfirmClearMessages] = useState(false);

  // Per-room composer drafts (survives switching between rooms)
  const [draftsByRoomId, setDraftsByRoomId] = useState<Record<string, RoomComposerDraft>>({});
  const [preparingFiles, setPreparingFiles] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const composerContainerRef = useRef<HTMLDivElement | null>(null);

  // @mention autocomplete state
  const [mentionCaretPos, setMentionCaretPos] = useState<number | null>(null);
  const [mentionDismissedStart, setMentionDismissedStart] = useState<number | null>(null);
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0);

  // Smart auto-scroll to bottom
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const isPinnedToBottomRef = useRef(true);
  const lastScrolledRoomIdRef = useRef<string | null>(null);
  const [scrollUpRoomId, setScrollUpRoomId] = useState<string | null>(null);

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

  const mac = preferredMac(
    connectedEnvironmentIds.map((environmentId) => ({
      environmentId,
      serverConfig: serverConfigsByEnv.get(environmentId),
    })),
  );
  const defaultProject =
    liveProjects.find((p) => p.environmentId === mac?.environmentId) ??
    liveProjects.find((project) => connectedSet.has(project.environmentId)) ??
    liveProjects[0] ??
    null;

  const activeRoom =
    roomsState.rooms.find((room) => room.id === roomsState.activeRoomId) ??
    roomsState.rooms[0] ??
    null;
  const activeRoomId = activeRoom?.id ?? null;

  const currentDraft =
    activeRoomId !== null
      ? (draftsByRoomId[activeRoomId] ?? EMPTY_COMPOSER_DRAFT)
      : EMPTY_COMPOSER_DRAFT;
  const composerText = currentDraft.text;
  const files = currentDraft.files;

  const updateRoomDraft = (
    roomId: string | null,
    updater: (draft: RoomComposerDraft) => RoomComposerDraft,
  ) => {
    if (roomId === null) return;
    setDraftsByRoomId((prev) => ({
      ...prev,
      [roomId]: updater(prev[roomId] ?? EMPTY_COMPOSER_DRAFT),
    }));
  };

  const setComposerText = (next: string | ((previous: string) => string)) => {
    updateRoomDraft(activeRoomId, (draft) => ({
      ...draft,
      text: typeof next === "function" ? next(draft.text) : next,
    }));
  };

  const activeProject =
    activeRoom && activeRoom.projectKey.length > 0
      ? (projectByKey.get(activeRoom.projectKey) ?? null)
      : null;
  const activeEnvironmentId = activeProject?.environmentId ?? null;
  const bots = useGroupBotCatalog(activeEnvironmentId);
  const itemsOpen = Boolean(activeRoom && itemsRoomId === activeRoom.id);
  const syncEnvironmentId =
    activeEnvironmentId ?? defaultProject?.environmentId ?? connectedEnvironmentIds[0] ?? null;
  useGroupRoomsServerSync(syncEnvironmentId);
  const activeEnvironmentOnline =
    activeEnvironmentId !== null && connectedSet.has(activeEnvironmentId);
  const activeEnvironmentOperable =
    activeEnvironmentId !== null &&
    readEnvironmentScope(activeEnvironmentId, AuthOrchestrationOperateScope);
  const activeServerConfig =
    activeEnvironmentId !== null ? serverConfigsByEnv.get(activeEnvironmentId) : undefined;
  const modelCatalog = buildModelCatalogOptions(activeProject, activeServerConfig);
  const participantForm = useGroupChatRoomsParticipantForm({
    activeRoom,
    modelCatalog,
    locale,
  });
  const { resetMemberForm } = participantForm;

  const isActiveRoomRunning = activeRoom !== null && activeRoomRun.isRunning;
  const speakingParticipants = new Set(
    activeRoom?.messages
      .filter((message) => message.role === "assistant" && message.status === "streaming")
      .map((message) => message.participantId),
  );
  for (const job of activeRoom?.runtime?.active ?? []) speakingParticipants.add(job.memberId);
  const discussionMeta = buildDiscussionMetaMap(activeRoom?.messages ?? []);
  const currentRound = activeRoomRun.currentRound;
  const stoppingAll = activeRoomRun.stopping;
  const liveReplyByMessageId = activeRoomRun.liveReplyByMessageId;
  const pendingRequestsByMessageId = activeRoomRun.pendingRequestsByMessageId;

  const activeRoomHasStaleInProgress =
    activeRoom !== null &&
    !isActiveRoomRunning &&
    activeRoom.messages.some(
      (message) => message.status === "streaming" || message.status === "pending",
    );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles stale persisted streaming messages against server thread projections after a page reload
  useEffect(() => {
    if (activeRoomId === null || !activeRoomHasStaleInProgress) return;
    reconcileGroupRoomAfterReload(activeRoomId, locale);
  }, [activeRoomHasStaleInProgress, activeRoomId, locale]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the room composer in the unified focused composer registry so quick prompts and references land here
  useEffect(() => {
    if (activeRoomId === null) return;
    const targetId = `rooms:${activeRoomId}`;
    return registerActiveComposerTarget({
      id: targetId,
      kind: "rooms",
      insertText: (snippet) => {
        setDraftsByRoomId((prev) => {
          const current = prev[activeRoomId] ?? EMPTY_COMPOSER_DRAFT;
          return {
            ...prev,
            [activeRoomId]: {
              ...current,
              text: appendComposerSnippet(current.text, snippet),
            },
          };
        });
        return true;
      },
      focus: () => {
        composerContainerRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      },
    });
  }, [activeRoomId]);

  const showScrollToBottom = activeRoomId !== null && scrollUpRoomId === activeRoomId;
  const timelineMessageCount = activeRoom?.messages.length ?? 0;
  let streamingCharsTotal = 0;
  for (const text of Object.values(liveReplyByMessageId)) {
    streamingCharsTotal += text.length;
  }
  const scrollSyncToken = `${activeRoomId ?? ""}:${timelineMessageCount}:${streamingCharsTotal}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes DOM scrollTop with incoming messages and room switches when pinned to bottom
  useEffect(() => {
    const el = timelineScrollRef.current;
    if (!el || scrollSyncToken.length === 0) return;
    if (lastScrolledRoomIdRef.current !== activeRoomId) {
      lastScrolledRoomIdRef.current = activeRoomId;
      isPinnedToBottomRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (isPinnedToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeRoomId, scrollSyncToken]);

  const handleTimelineScroll = () => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distanceFromBottom <= SCROLL_PIN_THRESHOLD_PX;
    isPinnedToBottomRef.current = pinned;
    setScrollUpRoomId(pinned ? null : activeRoomId);
  };

  const scrollTimelineToBottom = () => {
    const el = timelineScrollRef.current;
    isPinnedToBottomRef.current = true;
    setScrollUpRoomId(null);
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  };

  const anyMemberThreadRunning =
    activeRoom !== null &&
    collectRunningGroupRoomThreads(activeRoom, (ref) =>
      isGroupRoomThreadRunning(threadShellByKey.get(scopedThreadKey(ref))),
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

  const handleCreateRoom = () => {
    const created = createDefaultGroupRoom({
      defaultProject,
      serverConfigsByEnv,
      roomName: t("Default room name", { index: roomsState.rooms.length + 1 }),
    });
    if (created) {
      resetMemberForm();
    }
  };

  const handleInsertMention = (token: string) => {
    setComposerText((prev) => {
      const needsSpace = prev.length > 0 && !/\s$/.test(prev);
      return `${prev}${needsSpace ? " " : ""}@${token} `;
    });
    setMentionCaretPos(null);
    composerContainerRef.current?.querySelector("textarea")?.focus();
  };

  const handleAttachFiles = async (rawFiles: readonly File[]) => {
    if (activeRoomId === null || rawFiles.length === 0) return;
    const targetRoomId = activeRoomId;
    setPreparingFiles(true);
    const { accepted, rejectedCount } = await prepareDraftImageFiles(rawFiles);
    setPreparingFiles(false);
    if (rejectedCount > 0) {
      toastManager.add({ type: "error", title: t("Could not attach images") });
    }
    if (accepted.length === 0) return;
    updateRoomDraft(targetRoomId, (draft) => {
      const bySignature = new Map<string, RoomDraftImageFile>();
      for (const existing of draft.files) {
        bySignature.set(existing.signature, existing);
      }
      for (const incoming of accepted) {
        if (!bySignature.has(incoming.signature)) {
          bySignature.set(incoming.signature, incoming);
        }
      }
      return {
        ...draft,
        files: [...bySignature.values()].slice(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS),
      };
    });
  };

  const handleStopAll = async () => {
    if (!activeRoom || stoppingAll) return;
    const stopped = await stopGroupRoomRun(activeRoom.id, {
      appendAbortNotice: true,
      locale,
    }).catch((error: unknown) => {
      toastManager.add({ type: "error", title: String(error) });
      return false;
    });
    if (!stopped) return;
    toastManager.add({
      type: "info",
      title: t("Stopped all toast"),
    });
  };

  const assistantForMember = (member: GroupRoomParticipant | undefined) => {
    const ref = member?.assistantRef;
    return ref ? threadShellByKey.get(`${ref.environmentId}:${ref.threadId}`) : undefined;
  };
  const roomMemberAvatar = (member: GroupRoomParticipant | undefined) => {
    const profile = assistantForMember(member)?.assistantProfile;
    return profile?.avatarPreset ?? profile?.preset;
  };
  const roomHost = activeRoom?.participants.find(
    (member) => assistantForMember(member)?.assistantProfile?.kind === "butler",
  );
  const isRoomHost = (id: string | undefined) => roomHost !== undefined && roomHost.id === id;

  const resolveEligibleParticipants = (room: GroupChatRoom): readonly GroupRoomParticipant[] =>
    room.participants.filter((member) => {
      if (
        !member.assistantRef ||
        member.assistantRef.environmentId !== parseRoomProjectKey(room.projectKey)?.environmentId
      )
        return true;
      const assistant = threadShellByKey.get(
        `${member.assistantRef.environmentId}:${member.assistantRef.threadId}`,
      );
      return (
        (member.botId !== undefined || assistant?.assistantProfile !== undefined) &&
        assistant?.assistantProfile?.allowDelegation !== false &&
        !assistant?.archivedAt &&
        !assistant?.deletedAt
      );
    });

  const validateRoomDispatchable = (room: GroupChatRoom): EnvironmentProject | null => {
    if (room.participants.length === 0) {
      toastManager.add({
        type: "warning",
        title: t("At least one participant required"),
      });
      return null;
    }
    const parsedProject = parseRoomProjectKey(room.projectKey);
    const project = parsedProject ? (projectByKey.get(room.projectKey) ?? null) : null;
    if (!project) {
      toastManager.add({
        type: "warning",
        title: t("Room project required"),
      });
      return null;
    }
    if (!connectedSet.has(project.environmentId)) {
      toastManager.add({
        type: "warning",
        title: t("Send failed offline"),
      });
      return null;
    }
    if (!readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add({
        type: "warning",
        title: t("Room no operate scope"),
      });
      return null;
    }
    return project;
  };

  const handleSendRoomMessage = async () => {
    if (!activeRoom || isActiveRoomRunning || preparingFiles) return;
    const trimmed = composerText.trim();
    if (trimmed.length === 0) return;

    const project = validateRoomDispatchable(activeRoom);
    if (!project) return;

    const eligibleParticipants = resolveEligibleParticipants(activeRoom);
    const targetParticipants = resolveMentionedParticipants(
      trimmed,
      activeRoom.participants,
    ).filter((member) => eligibleParticipants.includes(member));
    if (targetParticipants.length === 0) {
      toastManager.add({ type: "warning", title: t("No available room members") });
      return;
    }

    let uploadAttachments: readonly UploadChatImageAttachment[] = [];
    let messageAttachments: readonly GroupRoomMessageAttachment[] = [];
    if (files.length > 0) {
      setPreparingFiles(true);
      const prepared = await prepareUploadAndTimelineAttachments(files);
      setPreparingFiles(false);
      if (prepared === null) {
        toastManager.add({ type: "error", title: t("Could not attach images") });
        return;
      }
      if (getGroupRoomsSnapshot().activeRoomId !== activeRoom.id) return;
      uploadAttachments = prepared.uploadAttachments;
      messageAttachments = prepared.messageAttachments;
    }

    updateRoomDraft(activeRoom.id, () => EMPTY_COMPOSER_DRAFT);
    setMentionCaretPos(null);
    isPinnedToBottomRef.current = true;
    setScrollUpRoomId(null);

    void startGroupRoomRun({
      room: activeRoom,
      project,
      userMessage: trimmed,
      files,
      attachments: uploadAttachments,
      messageAttachments,
      targetParticipants,
      hostParticipantId: roomHost?.id,
      locale,
    }).catch((error: unknown) => {
      updateRoomDraft(activeRoom.id, (draft) =>
        draft.text || draft.files.length ? draft : { text: trimmed, files },
      );
      toastManager.add({
        type: "error",
        title: error instanceof Error ? error.message : t("Send failed offline"),
      });
    });
  };

  const handleContinueDiscussion = () => {
    if (!activeRoom || isActiveRoomRunning || preparingFiles) return;
    const latestTopic = activeRoom.messages.findLast(
      (message) => message.role === "user" || message.topicReset,
    );
    if (latestTopic?.topicReset) {
      composerContainerRef.current?.querySelector("textarea")?.focus();
      return;
    }
    if (!latestTopic?.text.trim()) {
      composerContainerRef.current?.querySelector("textarea")?.focus();
      return;
    }
    const project = validateRoomDispatchable(activeRoom);
    if (!project) return;

    const eligibleParticipants = resolveEligibleParticipants(activeRoom);
    const targetParticipants = resolveMentionedParticipants(
      latestTopic.text,
      activeRoom.participants,
    ).filter((member) => eligibleParticipants.includes(member));
    if (targetParticipants.length === 0) {
      toastManager.add({ type: "warning", title: t("No available room members") });
      return;
    }

    isPinnedToBottomRef.current = true;
    setScrollUpRoomId(null);

    void continueGroupRoomRun({
      room: activeRoom,
      project,
      targetParticipants,
      hostParticipantId: roomHost?.id,
      locale,
    }).catch((error) => toastManager.add({ type: "error", title: String(error) }));
  };

  const handleRetryMessage = (messageId: string) => {
    if (!activeRoom || isActiveRoomRunning || preparingFiles) return;
    const project = validateRoomDispatchable(activeRoom);
    if (!project) return;
    void retryGroupRoomMessage({
      room: activeRoom,
      project,
      messageId,
      locale,
    });
  };

  const handleGenerateSummary = (retryMessageId?: string) => {
    if (!activeRoom || isActiveRoomRunning || preparingFiles) return;
    const project = validateRoomDispatchable(activeRoom);
    if (!project) return;
    isPinnedToBottomRef.current = true;
    setScrollUpRoomId(null);
    void summarizeGroupRoom({
      room: activeRoom,
      project,
      hostParticipantId: roomHost?.id,
      retryMessageId,
      locale,
    });
  };

  const handleCopySummaryMarkdown = async (markdown: string) => {
    const copied = await copyTextToClipboard(markdown);
    toastManager.add({
      type: copied ? "success" : "error",
      title: copied ? t("Summary copied toast") : t("Copy failed"),
    });
  };

  const handleCreateTaskFromConclusion = (topic: string, conclusions: string) => {
    if (!activeRoom || !activeProject) return;
    void handleNewThread(scopeProjectRef(activeProject.environmentId, activeProject.id), {
      forceNew: true,
      prompt: t("Room task prompt", {
        room: activeRoom.name,
        topic,
        conclusions,
      }),
    });
  };

  // @mention autocomplete derivation
  const effectiveMaxRounds = activeRoom
    ? clampGroupRoomMaxRounds(activeRoom.maxRounds)
    : GROUP_ROOM_DEFAULT_ROUNDS;

  const topicResetIndex = activeRoom?.messages.findLastIndex((message) => message.topicReset) ?? -1;
  const topicMessages = activeRoom?.messages.slice(topicResetIndex + 1);
  const latestDiscussion = topicMessages?.findLast((message) => message.role === "user");
  const lastCompletion = topicMessages?.findLast((message) =>
    discussionMeta.byCompletionId.has(message.id),
  );
  const summarized =
    !isActiveRoomRunning &&
    lastCompletion !== undefined &&
    lastCompletion.createdAt >= (latestDiscussion?.createdAt ?? "");
  const roundsRun = isActiveRoomRunning ? currentRound : (lastCompletion?.round ?? 0);
  return (
    <SidebarInset className="h-full min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
        <GroupChatRoomsTopBar
          activeRoom={activeRoom}
          activeProject={activeProject}
          liveProjects={liveProjects}
          summarized={summarized}
          isActiveRoomRunning={isActiveRoomRunning}
          anyMemberThreadRunning={anyMemberThreadRunning}
          stoppingAll={stoppingAll}
          showParticipantsPanel={showParticipantsPanel}
          handleStopAll={handleStopAll}
          handleContinueDiscussion={handleContinueDiscussion}
          handleCreateRoom={handleCreateRoom}
          resetMemberForm={resetMemberForm}
          roomMemberAvatar={roomMemberAvatar}
          itemsOpen={itemsOpen}
          onToggleItems={() => setItemsRoomId(itemsOpen ? null : activeRoomId)}
          onSchedule={() => {
            if (activeRoom && activeProject)
              void navigate({
                to: "/schedule",
                search: {
                  environmentId: activeProject.environmentId,
                  groupRoomId: activeRoom.id,
                  filter: undefined,
                },
              });
          }}
          onNewTopic={() => {
            if (!activeRoom) return;
            appendGroupRoomMessage(activeRoom.id, {
              role: "system",
              authorName: t("System label"),
              text: t("Group topic started"),
              round: 0,
              status: "done",
              topicReset: true,
            });
            resetIdleGroupRoomRun(activeRoom.id);
            composerContainerRef.current?.querySelector("textarea")?.focus();
          }}
          onClearTimeline={() => setConfirmClearMessages(true)}
          onDeleteRoom={setRoomPendingDelete}
        />
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {!activeRoom ? (
            <div className="m-auto grid gap-2 p-4 text-center">
              <h2 className="text-sm font-medium">{t("No rooms yet")}</h2>
              <p className="text-xs text-muted-foreground">{t("Timeline empty hint")}</p>
              <div>
                <Button size="sm" onClick={handleCreateRoom}>
                  <PlusIcon />
                  {t("New room")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {activeRoom.participants.length > 0 ? (
                <div
                  role="group"
                  aria-label={t("Participants panel")}
                  className="flex min-h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-4.5 py-1.5 [scrollbar-width:none]"
                >
                  {activeRoom.participants.map((member) => {
                    const speaking = speakingParticipants.has(member.id);
                    const muted = member.muted === true;
                    return (
                      <button
                        key={member.id}
                        type="button"
                        disabled={isActiveRoomRunning}
                        aria-label={t("Mention member", { name: member.name })}
                        onClick={() => handleInsertMention(member.handle)}
                        className={cn(
                          "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border px-2 text-2xs text-muted-foreground outline-none enabled:cursor-pointer enabled:hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          muted && "opacity-60",
                        )}
                      >
                        <BotGroupMemberAvatar
                          member={member}
                          environmentId={activeEnvironmentId ?? undefined}
                          preset={roomMemberAvatar(member)}
                          seed={member.id}
                          size="sm"
                          statusRing={speaking ? "running" : "idle"}
                          className="size-5"
                        />
                        <span className="max-w-28 truncate text-xs font-medium text-foreground">
                          {member.name}
                        </span>
                        <span className={cn(speaking && "text-primary")}>
                          {t(
                            speaking
                              ? "Member speaking"
                              : muted
                                ? "Member muted"
                                : isRoomHost(member.id)
                                  ? "Room host"
                                  : "Member idle",
                          )}
                        </span>
                        <span aria-hidden className="max-w-24 truncate font-mono">
                          @{member.handle}
                        </span>
                      </button>
                    );
                  })}
                  <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                    {t("Round progress", { max: effectiveMaxRounds, current: roundsRun })}
                  </span>
                </div>
              ) : null}

              {activeRoom.runtime && activeEnvironmentId && (
                <GroupRoomRuntimePanel
                  room={activeRoom}
                  environmentId={activeEnvironmentId}
                  canAnswer={activeEnvironmentOperable}
                />
              )}
              {storageError !== null ? (
                <div
                  role="alert"
                  className="flex shrink-0 items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive sm:px-4"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {t("Storage quota exceeded title")} · {t("Storage quota exceeded hint")}
                    </span>
                  </div>
                  <Button size="xs" variant="ghost" onClick={() => clearGroupRoomsStorageError()}>
                    {t("Dismiss notice")}
                  </Button>
                </div>
              ) : null}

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
                <GroupChatRoomsParticipants
                  activeRoom={activeRoom}
                  bots={bots}
                  activeEnvironmentId={activeEnvironmentId}
                  threads={threads}
                  threadShellByKey={threadShellByKey}
                  isActiveRoomRunning={isActiveRoomRunning}
                  participantForm={participantForm}
                  openThreadPrimary={openThreadPrimary}
                />
              ) : null}

              {/* Unified room message timeline */}
              <GroupRoomTimeline
                discussionMeta={discussionMeta}
                latestDiscussion={latestDiscussion}
                activeRoom={activeRoom}
                activeProject={activeProject}
                activeEnvironmentOnline={activeEnvironmentOnline}
                activeEnvironmentOperable={activeEnvironmentOperable}
                isActiveRoomRunning={isActiveRoomRunning}
                timelineScrollRef={timelineScrollRef}
                handleTimelineScroll={handleTimelineScroll}
                liveReplyByMessageId={liveReplyByMessageId}
                topicResetIndex={topicResetIndex}
                roomMemberAvatar={roomMemberAvatar}
                isRoomHost={isRoomHost}
                handleGenerateSummary={handleGenerateSummary}
                handleCopySummaryMarkdown={handleCopySummaryMarkdown}
                handleCreateTaskFromConclusion={handleCreateTaskFromConclusion}
                handleRetryMessage={handleRetryMessage}
                openThreadPrimary={openThreadPrimary}
                openThreadSplit={openThreadSplit}
              />

              {/* Floating scroll-to-bottom button when user scrolls up */}
              {showScrollToBottom ? (
                <div className="pointer-events-none absolute right-6 bottom-28 z-10 flex justify-end">
                  <div className="pointer-events-auto">
                    <Button size="xs" variant="secondary" onClick={scrollTimelineToBottom}>
                      <ArrowDownIcon aria-hidden />
                      {t("Scroll to bottom")}
                    </Button>
                  </div>
                </div>
              ) : null}

              <Separator />

              <BotGroupApprovalDock
                key={activeRoom.id}
                room={activeRoom}
                live={pendingRequestsByMessageId}
                threadShellByKey={threadShellByKey}
              />

              <GroupChatRoomsComposer
                activeEnvironmentId={activeEnvironmentId}
                activeRoom={activeRoom}
                activeRoomId={activeRoomId}
                isActiveRoomRunning={isActiveRoomRunning}
                activeEnvironmentOnline={activeEnvironmentOnline}
                activeEnvironmentOperable={activeEnvironmentOperable}
                summarized={summarized}
                effectiveMaxRounds={effectiveMaxRounds}
                composerText={composerText}
                setComposerText={setComposerText}
                files={files}
                fileInput={fileInput}
                composerContainerRef={composerContainerRef}
                preparingFiles={preparingFiles}
                updateRoomDraft={updateRoomDraft}
                mentionCaretPos={mentionCaretPos}
                setMentionCaretPos={setMentionCaretPos}
                mentionSelectedIndex={mentionSelectedIndex}
                setMentionSelectedIndex={setMentionSelectedIndex}
                mentionDismissedStart={mentionDismissedStart}
                setMentionDismissedStart={setMentionDismissedStart}
                roomMemberAvatar={roomMemberAvatar}
                handleAttachFiles={handleAttachFiles}
                handleInsertMention={handleInsertMention}
                handleSendRoomMessage={handleSendRoomMessage}
              />
            </div>
          )}
          {itemsOpen && activeRoom && activeEnvironmentId ? (
            <BotGroupItemsPanel
              key={`${activeEnvironmentId}:${activeRoom.id}`}
              participants={activeRoom.participants}
              environmentId={activeEnvironmentId}
              canOperate={activeEnvironmentOperable}
            />
          ) : null}
        </div>
      </div>

      {/* Delete room confirmation dialog (default preserves underlying threads) */}
      <GroupRoomDeleteDialog
        room={roomPendingDelete}
        connectedSet={connectedSet}
        onClose={() => setRoomPendingDelete(null)}
        onDeleted={(deletedRoomId) => {
          setDraftsByRoomId((prev) => {
            if (!Object.hasOwn(prev, deletedRoomId)) return prev;
            const next = { ...prev };
            delete next[deletedRoomId];
            return next;
          });
          resetMemberForm();
        }}
      />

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
                if (activeRoom) {
                  clearGroupRoomMessages(activeRoom.id);
                  resetIdleGroupRoomRun(activeRoom.id);
                }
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
