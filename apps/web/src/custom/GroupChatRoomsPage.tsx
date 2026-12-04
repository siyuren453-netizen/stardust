import { AgentStatusRing } from "../components/shell/AgentStatusMark";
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
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type UploadChatImageAttachment,
  type ProviderApprovalDecision,
  type ProviderInstanceId,
  type RuntimeRequestId,
  type ScopedThreadRef,
  type ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CheckIcon,
  Columns2Icon,
  Settings2Icon,
  StarIcon,
  ArrowUpIcon,
  FolderIcon,
  AtSignIcon,
  PaperclipIcon,
  EraserIcon,
  ListTodoIcon,
  OctagonXIcon,
  PencilIcon,
  PlusIcon,
  ShieldAlertIcon,
  Trash2Icon,
  UnlinkIcon,
  UserPlusIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { PageTopBar } from "../components/shell/PageTopBar";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { useAssistantText } from "./i18n/assistantText";
import { ApprovalText } from "../components/chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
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
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn, randomUUID } from "../lib/utils";
import { readFileAsDataUrl } from "../lib/imageCompression";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  appendComposerSnippet,
  markActiveComposerTarget,
  registerActiveComposerTarget,
} from "./activeComposerRegistry";
import { AssistantAvatar } from "./AssistantAvatar";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import {
  isGroupRoomThreadRunning,
  reconcileGroupRoomAfterReload,
  resetIdleGroupRoomRun,
  startGroupRoomRun,
  stopGroupRoomRun,
  useGroupRoomRunSnapshot,
  type GroupRoomMessagePendingRequests,
} from "./groupRoomRunManager";
import { collectRunningGroupRoomThreads } from "./groupRoomRuns";
import {
  orchestratorRoomsText,
  useOrchestratorRoomsText,
  type OrchestratorRoomsCopyKey,
} from "./i18n/orchestratorRoomsText";
import {
  addGroupRoomParticipant,
  bindGroupRoomParticipantThread,
  clampGroupRoomMaxRounds,
  clearGroupRoomMessages,
  collectOrphanedGroupRoomThreadRefs,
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

function roomDiscussionCompletions(messages: readonly GroupRoomMessage[]) {
  const completions = new Map<string, { topic: string; replies: readonly GroupRoomMessage[] }>();
  let topic = "";
  let replies: GroupRoomMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      topic = message.text;
      replies = [];
    } else if (message.role === "assistant" && message.status === "done" && message.text.trim()) {
      replies.push(message);
    } else if (
      message.role === "system" &&
      (message.discussionCompleted ||
        (["en", "zh-CN"] as const).some(
          (locale) =>
            message.text ===
            orchestratorRoomsText("System budget finished notice", { max: message.round }, locale),
        ))
    ) {
      const finalRound = Math.max(0, ...replies.map((reply) => reply.round));
      completions.set(message.id, {
        topic,
        replies: replies.filter((reply) => reply.round === finalRound),
      });
      replies = [];
    }
  }
  return completions;
}

const ROUND_BUDGET_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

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

function GroupRoomInlineApproval({
  threadRef,
  approval,
  t,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly approval: ThreadPendingApproval;
  readonly t: ReturnType<typeof useOrchestratorRoomsText>["t"];
}) {
  const canRespond = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRespond = async (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => {
    if (!canRespond || responding) return;
    setResponding(true);
    setError(null);
    const result = await respond({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, requestId, decision },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : t("Failed to submit response"));
    }
    setResponding(false);
    return result;
  };

  return (
    <div
      data-group-room-inline-approval={approval.requestId}
      className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/8 p-2.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-medium text-warning-foreground">
        <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
        <span>{t("Approval required inline")}</span>
      </div>
      <ApprovalText
        text={approval.detail || approval.requestKind}
        className="rounded-md bg-background/80 px-2 py-1.5 font-mono text-2xs"
      />
      {approval.reason ? <p className="text-2xs text-muted-foreground">{approval.reason}</p> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <ComposerPendingApprovalActions
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={handleRespond}
        />
      </div>
      {error ? (
        <p role="alert" className="text-2xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function GroupRoomInlineUserInput({
  threadRef,
  userInput,
  t,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly userInput: ThreadPendingUserInput;
  readonly t: ReturnType<typeof useOrchestratorRoomsText>["t"];
}) {
  const canRespond = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    canRespond &&
    userInput.responseCapability === "live" &&
    !submitting &&
    userInput.questions.every((question) => (answers[question.id] ?? "").trim().length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    const trimmedAnswers: Record<string, string> = {};
    for (const question of userInput.questions) {
      const value = (answers[question.id] ?? "").trim();
      if (value.length > 0) trimmedAnswers[question.id] = value;
    }
    const result = await respond({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        requestId: userInput.requestId,
        answers: trimmedAnswers,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : t("Failed to submit response"));
    }
    setSubmitting(false);
  };

  return (
    <div
      data-group-room-inline-question={userInput.requestId}
      className="flex flex-col gap-2 rounded-lg border border-info/35 bg-info/8 p-2.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-medium text-info-foreground">
        <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
        <span>{t("Question required inline")}</span>
      </div>
      {userInput.questions.map((question) => {
        const currentValue = answers[question.id] ?? "";
        return (
          <div key={question.id} className="flex flex-col gap-1.5">
            <p className="font-medium text-foreground">{question.question}</p>
            {question.options && question.options.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {question.options.map((option) => {
                  const selected = currentValue === option.label;
                  return (
                    <Button
                      key={option.label}
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      disabled={!canRespond || submitting}
                      onClick={() =>
                        setAnswers((prev) => ({ ...prev, [question.id]: option.label }))
                      }
                    >
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {question.allowCustomAnswer !== false ? (
              <Input
                size="compact"
                value={currentValue}
                disabled={!canRespond || submitting}
                onChange={(event) =>
                  setAnswers((prev) => ({
                    ...prev,
                    [question.id]: event.currentTarget.value,
                  }))
                }
                placeholder={t("Custom answer placeholder")}
                aria-label={question.question}
              />
            ) : null}
          </div>
        );
      })}
      <div className="flex items-center justify-end gap-2">
        <Button
          size="xs"
          variant="default"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
        >
          {submitting ? t("Submitting answer") : t("Submit answer")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-2xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function GroupRoomInlinePendingRequests({
  pending,
  t,
}: {
  readonly pending: GroupRoomMessagePendingRequests;
  readonly t: ReturnType<typeof useOrchestratorRoomsText>["t"];
}) {
  if (pending.approvals.length === 0 && pending.userInputs.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {pending.approvals.map((approval) => (
        <GroupRoomInlineApproval
          key={approval.requestId}
          threadRef={pending.threadRef}
          approval={approval}
          t={t}
        />
      ))}
      {pending.userInputs.map((userInput) => (
        <GroupRoomInlineUserInput
          key={userInput.requestId}
          threadRef={pending.threadRef}
          userInput={userInput}
          t={t}
        />
      ))}
    </div>
  );
}

export function GroupChatRoomsPage() {
  return <GroupChatRoomsContent />;
}

export function GroupChatRoomsContent({ secondary = false }: { secondary?: boolean } = {}) {
  const assistantText = useAssistantText();
  const { t, locale } = useOrchestratorRoomsText();
  const navigate = useNavigate();
  const { handleNewThread } = useHandleNewThread();
  const navigateToMainApp = useNavigateToMainApp();
  const roomsState = useGroupChatRoomsState();
  const activeRoomRun = useGroupRoomRunSnapshot(roomsState.activeRoomId);
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigsByEnv = useAtomValue(environmentServerConfigsAtom);

  const [showParticipantsPanel, setShowParticipantsPanel] = useState(false);
  const [roomOptionsOpen, setRoomOptionsOpen] = useState(false);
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

  // Discussion composer state
  const [composerDraft, setComposerDraft] = useState({
    roomId: roomsState.activeRoomId,
    text: "",
    files: [] as File[],
  });
  if (composerDraft.roomId !== roomsState.activeRoomId)
    setComposerDraft({ roomId: roomsState.activeRoomId, text: "", files: [] });
  const composerText = composerDraft.text;
  const files = composerDraft.files;
  const setComposerText = (next: string | ((previous: string) => string)) =>
    setComposerDraft((draft) => ({
      ...draft,
      text: typeof next === "function" ? next(draft.text) : next,
    }));
  const [preparingFiles, setPreparingFiles] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const composerContainerRef = useRef<HTMLDivElement | null>(null);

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

  const isActiveRoomRunning = activeRoom !== null && activeRoomRun.isRunning;
  const speakingParticipants = new Set(
    activeRoom?.messages
      .filter((message) => message.role === "assistant" && message.status === "streaming")
      .map((message) => message.participantId),
  );
  const discussionCompletions = roomDiscussionCompletions(activeRoom?.messages ?? []);
  const currentRound = activeRoomRun.currentRound;
  const stoppingAll = activeRoomRun.stopping;
  const liveReplyByMessageId = activeRoomRun.liveReplyByMessageId;
  const pendingRequestsByMessageId = activeRoomRun.pendingRequestsByMessageId;
  const activeRoomId = activeRoom?.id ?? null;
  const activeRoomHasStaleInProgress =
    activeRoom !== null &&
    !isActiveRoomRunning &&
    activeRoom.messages.some(
      (message) => message.status === "streaming" || message.status === "pending",
    );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles stale persisted streaming messages against server thread projections after a page reload
  useEffect(() => {
    if (secondary || activeRoomId === null || !activeRoomHasStaleInProgress) return;
    reconcileGroupRoomAfterReload(activeRoomId, locale);
  }, [activeRoomHasStaleInProgress, activeRoomId, locale, secondary]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the room composer in the unified focused composer registry so quick prompts and references land here
  useEffect(() => {
    if (secondary || activeRoomId === null) return;
    const targetId = `rooms:${activeRoomId}`;
    return registerActiveComposerTarget({
      id: targetId,
      kind: "rooms",
      insertText: (snippet) => {
        setComposerDraft((draft) => ({
          ...draft,
          text: appendComposerSnippet(draft.text, snippet),
        }));
        return true;
      },
      focus: () => {
        composerContainerRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      },
    });
  }, [activeRoomId, secondary]);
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
    const roomId = roomPendingDelete.id;
    const orphanedThreadRefs = collectOrphanedGroupRoomThreadRefs(
      getGroupRoomsSnapshot().rooms,
      roomId,
    );
    void stopGroupRoomRun(roomId, {
      appendAbortNotice: false,
      resetAfterStop: true,
    }).then(() => {
      for (const ref of orphanedThreadRefs) {
        const envId = ref.environmentId as EnvironmentId;
        if (
          !connectedSet.has(envId) ||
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
    });
    deleteGroupRoom(roomId);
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
    composerContainerRef.current?.querySelector("textarea")?.focus();
  };

  const handleStopAll = async () => {
    if (!activeRoom || stoppingAll) return;
    const stopped = await stopGroupRoomRun(activeRoom.id, {
      appendAbortNotice: true,
      locale,
    });
    if (!stopped) return;
    toastManager.add({
      type: "info",
      title: t("Stopped all toast"),
    });
  };

  const handleSendRoomMessage = async (repeat?: string) => {
    if (!activeRoom || isActiveRoomRunning || preparingFiles) return;
    const trimmed = (repeat ?? composerText).trim();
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

    const eligibleParticipants = activeRoom.participants.filter((member) => {
      if (!member.assistantRef) return true;
      const assistant = threadShellByKey.get(
        member.assistantRef.environmentId + ":" + member.assistantRef.threadId,
      );
      return (
        assistant?.assistantProfile &&
        assistant.assistantProfile.allowDelegation !== false &&
        !assistant.archivedAt
      );
    });
    const targetParticipants = resolveMentionedParticipants(
      trimmed,
      activeRoom.participants,
    ).filter((member) => eligibleParticipants.includes(member));
    if (targetParticipants.length === 0) {
      toastManager.add({ type: "warning", title: t("No available room members") });
      return;
    }

    let attachments: UploadChatImageAttachment[] = [];
    if (!repeat && files.length > 0) {
      setPreparingFiles(true);
      try {
        attachments = await Promise.all(
          files.map(async (file) => ({
            type: "image",
            id: ChatAttachmentId.make(randomUUID()),
            name: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            dataUrl: await readFileAsDataUrl(file),
          })),
        );
      } catch {
        toastManager.add({ type: "error", title: t("Could not attach images") });
        setPreparingFiles(false);
        return;
      }
      setPreparingFiles(false);
      if (getGroupRoomsSnapshot().activeRoomId !== activeRoom.id) return;
    }
    if (!repeat) setComposerDraft({ roomId: roomsState.activeRoomId, text: "", files: [] });
    void startGroupRoomRun({
      room: repeat ? { ...activeRoom, maxRounds: 1 } : activeRoom,
      project,
      ...(repeat ? { maxRounds: 1 } : {}),
      userMessage: trimmed,
      attachments,
      targetParticipants,
      locale,
    });
  };

  const effectiveMaxRounds = activeRoom
    ? clampGroupRoomMaxRounds(activeRoom.maxRounds)
    : GROUP_ROOM_DEFAULT_ROUNDS;

  const roomAssistants =
    activeRoom && showParticipantsPanel
      ? threads.filter(
          (thread) =>
            thread.environmentId === activeEnvironmentId &&
            thread.assistantProfile !== undefined &&
            thread.assistantProfile.allowDelegation !== false &&
            !thread.deletedAt &&
            !thread.archivedAt &&
            !activeRoom.participants.some(
              ({ assistantRef }) => assistantRef?.threadId === thread.id,
            ),
        )
      : [];
  const assistantForMember = (member: GroupRoomParticipant | undefined) => {
    const ref = member?.assistantRef;
    return ref ? threadShellByKey.get(ref.environmentId + ":" + ref.threadId) : undefined;
  };
  const roomMemberAvatar = (member: GroupRoomParticipant | undefined) => {
    const profile = assistantForMember(member)?.assistantProfile;
    return profile?.avatarPreset ?? profile?.preset;
  };
  const roomHost = activeRoom?.participants.find(
    (member) => assistantForMember(member)?.assistantProfile?.kind === "butler",
  );
  const isRoomHost = (id: string | undefined) => roomHost !== undefined && roomHost.id === id;

  const latestDiscussion = activeRoom?.messages.findLast((message) => message.role === "user");
  const lastCompletion = activeRoom?.messages.findLast((message) =>
    discussionCompletions.has(message.id),
  );
  const summarized =
    !isActiveRoomRunning &&
    lastCompletion !== undefined &&
    lastCompletion.createdAt >= (latestDiscussion?.createdAt ?? "");
  const roundsRun = isActiveRoomRunning ? currentRound : (lastCompletion?.round ?? 0);
  const roomsList = (
    <aside
      aria-label={t("Rooms sidebar title")}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2 md:py-2.5">
        <span className="text-xs font-semibold text-foreground">
          {t("Rooms sidebar title")}{" "}
          <span className="font-normal text-muted-foreground">{roomsState.rooms.length}</span>
        </span>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={t("New room")}
          onClick={handleCreateRoom}
        >
          <PlusIcon />
        </Button>
      </div>

      {roomsState.rooms.length > 0 ? (
        <ul className="grid gap-0.5 px-2">
          {roomsState.rooms.map((room) => {
            const selected = activeRoom?.id === room.id;
            const isRenaming = renamingRoomId === room.id;
            const roomProject = projectByKey.get(room.projectKey);
            const completed = room.messages.at(-1)?.discussionCompleted === true;
            const running = room.messages.some((message) => message.status === "streaming");
            return (
              <li
                key={room.id}
                className={cn(
                  "group flex min-w-0 items-center gap-1 rounded-lg border px-2 py-1.25 transition-colors",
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
                    <span className="relative grid size-5.5 shrink-0 place-items-center rounded-full">
                      <StarIcon className="size-3.5 text-warning-foreground" aria-hidden />
                      <AgentStatusRing status={running ? "running" : "idle"} />
                    </span>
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
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {t("Participants count", { count: room.participants.length })} ·{" "}
                        {completed
                          ? assistantText("Summarized")
                          : (roomProject?.title ?? t("Select project"))}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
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
      ) : null}
      {activeRoom ? (
        <div className="px-2 pt-2">
          <h2 className="px-2 py-1 text-xs font-medium text-muted-foreground">
            {t("Room members count", { count: activeRoom.participants.length })}
          </h2>
          {activeRoom.participants.map((member) => (
            <div key={member.id} className="flex items-center gap-2.5 px-2 py-1.25">
              <AssistantAvatar
                preset={roomMemberAvatar(member)}
                seed={member.id}
                size="sm"
                statusRing={speakingParticipants.has(member.id) ? "running" : "idle"}
                className="size-5.5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-1">
                  <span className="truncate text-stardust-body font-medium">{member.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t(
                      speakingParticipants.has(member.id)
                        ? "Member speaking"
                        : isRoomHost(member.id)
                          ? "Room host"
                          : "Member idle",
                    )}
                  </span>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {shortModelName(member.model)}
                  {member.rolePrompt ? " · " + member.rolePrompt : ""}
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </aside>
  );
  const roundPicker = activeRoom ? (
    <Select
      value={String(effectiveMaxRounds)}
      disabled={isActiveRoomRunning}
      onValueChange={(value) => {
        const parsed = Number(value);
        if (parsed >= GROUP_ROOM_MIN_ROUNDS && parsed <= GROUP_ROOM_MAX_ROUNDS)
          updateGroupRoom(activeRoom.id, { maxRounds: parsed });
      }}
    >
      <SelectTrigger size="compact" variant="ghost" aria-label={t("Round budget")}>
        <SelectValue>{t("Round limit", { count: effectiveMaxRounds })}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {ROUND_BUDGET_OPTIONS.map((rounds) => (
          <SelectItem key={rounds} value={String(rounds)}>
            {t("{count} rounds", { count: rounds })}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  ) : null;
  const confirmations = (
    <>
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
    </>
  );
  if (secondary)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap gap-1 px-1 pb-2 text-xs">
          <Link to="/bots" className="rounded-full px-2 py-1 text-muted-foreground hover:bg-muted">
            {assistantText("All")}
          </Link>
          <Link
            to="/bots"
            search={{ assistantOnly: true }}
            className="rounded-full px-2 py-1 text-muted-foreground hover:bg-muted"
          >
            {assistantText("Assistant")}
          </Link>
          <span aria-current="page" className="rounded-full bg-muted px-2 py-1 font-medium">
            {assistantText("Rooms filter")}
          </span>
          <Link
            to="/bots"
            search={{ delegated: true }}
            className="rounded-full px-2 py-1 text-muted-foreground hover:bg-muted"
          >
            {assistantText("Tasks filter")}
          </Link>
        </div>
        {roomsList}
        {confirmations}
      </div>
    );

  return (
    <SidebarInset className="h-full min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
        <PageTopBar
          title={
            <span className="flex min-w-0 items-center gap-2">
              <StarIcon aria-hidden className="size-[19px] shrink-0 text-warning-foreground" />
              <span className="truncate">{activeRoom?.name ?? t("Group chat rooms")}</span>
            </span>
          }
          tags={
            activeRoom ? (
              <>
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
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => {
                      if (latestDiscussion?.text) void handleSendRoomMessage(latestDiscussion.text);
                      else composerContainerRef.current?.querySelector("textarea")?.focus();
                    }}
                  >
                    {t("Continue discussion")}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost-muted"
                  aria-expanded={showParticipantsPanel}
                  onClick={() => setShowParticipantsPanel(!showParticipantsPanel)}
                >
                  {t(showParticipantsPanel ? "Hide participants" : "Add participant")}
                </Button>
                <Popover open={roomOptionsOpen} onOpenChange={setRoomOptionsOpen}>
                  <PopoverTrigger
                    render={
                      <Button size="icon-xs" variant="ghost-muted" aria-label={t("Room options")} />
                    }
                  >
                    <Settings2Icon />
                  </PopoverTrigger>
                  <PopoverPopup align="end" width="sm" padding="compact">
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

                    <div className="mt-2 flex flex-wrap gap-1">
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
                          setConfirmClearMessages(true);
                        }}
                      >
                        <EraserIcon />
                        {t("Clear timeline")}
                      </Button>
                    </div>
                  </PopoverPopup>
                </Popover>
              </>
            ) : undefined
          }
        />
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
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
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {activeRoom.participants.length > 0 ? (
                <div
                  role="group"
                  aria-label={t("Participants panel")}
                  className="flex min-h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-4.5 py-1.5 [scrollbar-width:none]"
                >
                  {activeRoom.participants.map((member) => {
                    const speaking = speakingParticipants.has(member.id);
                    return (
                      <button
                        key={member.id}
                        type="button"
                        disabled={isActiveRoomRunning}
                        aria-label={t("Mention member", { name: member.name })}
                        onClick={() => handleInsertMention(member.handle)}
                        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border px-2 text-2xs text-muted-foreground outline-none enabled:cursor-pointer enabled:hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <AssistantAvatar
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
                              : isRoomHost(member.id)
                                ? "Room host"
                                : "Member idle",
                          )}
                        </span>
                        <span aria-hidden className="max-w-24 truncate">
                          @
                        </span>
                      </button>
                    );
                  })}
                  <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                    {t("Round progress", { max: effectiveMaxRounds, current: roundsRun })}
                  </span>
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
                <section
                  aria-label={t("Participants panel")}
                  className="flex max-h-[45dvh] shrink-0 flex-col gap-3 overflow-y-auto border-b border-border/60 bg-card/30 px-3 py-2.5 sm:px-4 sm:py-3 md:max-h-[36dvh]"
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
                                    <span className="truncate text-stardust-body font-semibold text-foreground">
                                      {member.name}
                                    </span>
                                    <span className="truncate font-mono text-2xs text-muted-foreground">
                                      @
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
                      {roomAssistants.length > 0 && editingParticipantId === null ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {roomAssistants.map((assistant) => (
                            <Button
                              key={assistant.id}
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                const profile = assistant.assistantProfile;
                                if (!profile) return;
                                addGroupRoomParticipant(activeRoom.id, {
                                  name: assistant.title,
                                  providerInstanceId: assistant.modelSelection.instanceId,
                                  model: assistant.modelSelection.model,
                                  assistantRef: {
                                    environmentId: assistant.environmentId,
                                    threadId: assistant.id,
                                  },
                                  rolePrompt: profile.role,
                                });
                              }}
                            >
                              <PlusIcon />
                              {assistant.title}
                            </Button>
                          ))}
                        </div>
                      ) : null}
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
              <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5.5 py-4 scrollbar-gutter-both">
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
                  <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5">
                    {activeRoom.messages.map((message) => {
                      if (message.role === "system") {
                        const completion = discussionCompletions.get(message.id);
                        if (completion) {
                          return (
                            <article key={message.id} className="ml-8 grid gap-2">
                              <div className="mx-auto rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                                {t("Discussion complete")}
                              </div>
                              <section className="rounded-lg border border-border bg-background">
                                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-stardust-body font-medium">
                                  <h3>{t("Discussion summary")}</h3>
                                  <span className="text-xs font-normal text-muted-foreground">
                                    {t("{count} rounds", { count: message.round })}
                                  </span>
                                </header>
                                <div className="grid gap-2 px-3 py-2.5 text-stardust-body">
                                  {completion.replies.map((reply) => (
                                    <ChatMarkdown
                                      key={reply.id}
                                      text={reply.text}
                                      cwd={activeProject?.workspaceRoot}
                                    />
                                  ))}
                                  {completion.replies.length === 0 ? message.text : null}
                                </div>
                                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-3 py-1.5">
                                  <span className="text-xs text-muted-foreground">
                                    {t("Participants count", { count: completion.replies.length })}{" "}
                                    · {t("{count} rounds", { count: message.round })}
                                  </span>
                                  {completion.replies.length > 0 ? (
                                    <Button
                                      size="xs"
                                      variant="outline"
                                      disabled={
                                        !activeProject ||
                                        !activeEnvironmentOnline ||
                                        !activeEnvironmentOperable
                                      }
                                      onClick={() => {
                                        if (!activeProject) return;
                                        void handleNewThread(
                                          scopeProjectRef(
                                            activeProject.environmentId,
                                            activeProject.id,
                                          ),
                                          {
                                            forceNew: true,
                                            prompt: t("Room task prompt", {
                                              room: activeRoom.name,
                                              topic: completion.topic,
                                              conclusions: completion.replies
                                                .map(
                                                  (reply) => `${reply.authorName}\n${reply.text}`,
                                                )
                                                .join("\n\n"),
                                            }),
                                          },
                                        );
                                      }}
                                    >
                                      <ListTodoIcon aria-hidden />
                                      {t("Create task from conclusion")}
                                    </Button>
                                  ) : null}
                                </footer>
                              </section>
                            </article>
                          );
                        }
                        return (
                          <div
                            key={message.id}
                            role="status"
                            className="border-y border-border/60 px-3 py-1.5 text-center text-xs text-muted-foreground"
                          >
                            <span className="break-words">{message.text}</span>
                          </div>
                        );
                      }

                      if (message.role === "user") {
                        return (
                          <div key={message.id} className="flex justify-end">
                            <article className="max-w-[90%] min-w-0 rounded-lg bg-muted px-3.5 py-2.5 text-foreground sm:max-w-2xl">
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
                      const pendingRequests = pendingRequestsByMessageId[message.id];
                      return (
                        <article key={message.id} className="flex min-w-0 flex-col gap-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <AssistantAvatar
                                preset={roomMemberAvatar(
                                  activeRoom.participants.find(
                                    ({ id }) => id === message.participantId,
                                  ),
                                )}
                                seed={message.participantId ?? message.authorName}
                                size="sm"
                                mood={
                                  message.status === "streaming"
                                    ? "working"
                                    : message.status === "error"
                                      ? "error"
                                      : "idle"
                                }
                              />
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="truncate text-stardust-body font-semibold text-foreground">
                                  {message.authorName}
                                </span>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                                  {t(
                                    isRoomHost(message.participantId) ? "Room host" : "Room reply",
                                  )}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {message.model ? shortModelName(message.model) + " · " : ""}
                                  {new Intl.DateTimeFormat(locale, {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  }).format(new Date(message.createdAt))}
                                </span>
                                {message.status !== "done" ? (
                                  <Badge size="sm" variant={badge.variant}>
                                    {t(badge.labelKey)}
                                  </Badge>
                                ) : null}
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
                            <ChatMarkdown
                              text={displayedText}
                              isStreaming={message.status === "streaming"}
                              streamingId={message.id}
                              cwd={activeProject?.workspaceRoot}
                              {...(activeProject?.environmentId
                                ? { environmentId: activeProject.environmentId }
                                : {})}
                              className="ml-8 max-w-[calc(100%-2rem)] rounded-lg border border-border bg-background px-3 py-2 text-sm leading-relaxed"
                            />
                          ) : message.status === "streaming" || message.status === "pending" ? (
                            <p className="text-2xs text-muted-foreground">{t(badge.labelKey)}…</p>
                          ) : null}

                          {pendingRequests ? (
                            <GroupRoomInlinePendingRequests pending={pendingRequests} t={t} />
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

              <div className="mx-5.5 mb-4 flex shrink-0 flex-col gap-1 rounded-lg border border-border bg-background/45 px-2 py-1.5">
                <div
                  ref={composerContainerRef}
                  className="text-stardust-body [&_textarea]:resize-none"
                  onFocusCapture={() => {
                    if (activeRoomId !== null) markActiveComposerTarget("rooms:" + activeRoomId);
                  }}
                >
                  <Textarea
                    unstyled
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
                    placeholder={t(
                      summarized ? "Room follow-up placeholder" : "Room input placeholder",
                    )}
                    aria-label={t("Room input placeholder")}
                  />
                </div>
                {files.length > 0 ? (
                  <div className="flex flex-wrap gap-1 px-2">
                    {files.map((file) => (
                      <Button
                        key={file.name}
                        size="xs"
                        variant="secondary"
                        aria-label={t("Remove image", { name: file.name })}
                        disabled={preparingFiles}
                        onClick={() =>
                          setComposerDraft((draft) => ({
                            ...draft,
                            files: draft.files.filter((item) => item !== file),
                          }))
                        }
                      >
                        {file.name}
                        <XIcon />
                      </Button>
                    ))}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-1">
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    hidden
                    onChange={(event) => {
                      const picked = Array.from(event.currentTarget.files ?? []).filter(
                        (file) =>
                          file.type.startsWith("image/") &&
                          file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
                      );
                      if (picked.length !== (event.currentTarget.files?.length ?? 0))
                        toastManager.add({ type: "error", title: t("Could not attach images") });
                      event.currentTarget.value = "";
                      setComposerDraft((draft) => ({
                        ...draft,
                        files: [
                          ...new Map(
                            [...draft.files, ...picked].map((file) => [file.name, file]),
                          ).values(),
                        ].slice(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS),
                      }));
                    }}
                  />
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={assistantText("Attach file")}
                    disabled={isActiveRoomRunning || preparingFiles}
                    onClick={() => fileInput.current?.click()}
                  >
                    <PaperclipIcon />
                  </Button>
                  <Popover>
                    <PopoverTrigger
                      render={
                        <Button size="xs" variant="ghost-muted" disabled={isActiveRoomRunning} />
                      }
                    >
                      <AtSignIcon />
                      {t("Mention participants")}
                    </PopoverTrigger>
                    <PopoverPopup align="start" width="sm" padding="compact">
                      <div className="grid gap-1">
                        <Button
                          size="xs"
                          variant="ghost-muted"
                          onClick={() => handleInsertMention("all")}
                        >
                          {t("Mention all")}
                        </Button>
                        {activeRoom.participants.map((member) => (
                          <Button
                            key={member.id}
                            size="xs"
                            variant="ghost-muted"
                            onClick={() => handleInsertMention(member.handle)}
                          >
                            {member.name} · @{member.handle}
                          </Button>
                        ))}
                      </div>
                    </PopoverPopup>
                  </Popover>
                  {roundPicker}
                  <span className="flex-1" />
                  <Button
                    size="icon-sm"
                    variant="default"
                    aria-label={t("Send message")}
                    disabled={
                      preparingFiles ||
                      isActiveRoomRunning ||
                      !composerText.trim() ||
                      !activeRoom.participants.length ||
                      !activeEnvironmentOnline ||
                      !activeEnvironmentOperable
                    }
                    onClick={() => void handleSendRoomMessage()}
                  >
                    <ArrowUpIcon />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {confirmations}
    </SidebarInset>
  );
}
