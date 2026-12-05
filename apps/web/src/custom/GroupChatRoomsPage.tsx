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
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ProviderOptionSelection,
  type RuntimeRequestId,
  type ScopedThreadRef,
  type ThreadId,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  AtSignIcon,
  CheckIcon,
  Columns2Icon,
  CopyIcon,
  EraserIcon,
  FileTextIcon,
  FolderIcon,
  ImageIcon,
  ListTodoIcon,
  OctagonXIcon,
  PaperclipIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Settings2Icon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  StarIcon,
  Trash2Icon,
  UnlinkIcon,
  UserPlusIcon,
  Volume2Icon,
  VolumeXIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { UiLocale } from "~/i18n";
import ChatMarkdown from "../components/ChatMarkdown";
import { ApprovalText } from "../components/chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { PageTopBar } from "../components/shell/PageTopBar";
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
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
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
import { readFileAsDataUrl } from "../lib/imageCompression";
import { cn, randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { environmentThreadStateAtom, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  appendComposerSnippet,
  markActiveComposerTarget,
  registerActiveComposerTarget,
} from "./activeComposerRegistry";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { AssistantAvatar } from "./AssistantAvatar";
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
  type GroupRoomMessagePendingRequests,
} from "./groupRoomRunManager";
import { collectRunningGroupRoomThreads } from "./groupRoomRuns";
import { useGroupRoomsServerSync } from "./groupRoomsSyncClient";
import {
  buildModelCatalogOptions,
  createDefaultGroupRoom,
  GroupRoomDeleteDialog,
  shortModelName,
  type ModelCatalogOption,
} from "./GroupRoomsSidebarList";
import { assistantPresetText, useAssistantText } from "./i18n/assistantText";
import {
  GROUP_ROOM_ALL_MENTION_TOKENS,
  orchestratorRoomsText,
  useOrchestratorRoomsText,
  type OrchestratorRoomsCopyKey,
} from "./i18n/orchestratorRoomsText";
import {
  addGroupRoomParticipant,
  applyMentionSuggestion,
  bindGroupRoomParticipantThread,
  buildAssistantRoomRolePrompt,
  clampGroupRoomMaxRounds,
  clearGroupRoomMessages,
  clearGroupRoomsStorageError,
  findActiveMentionQuery,
  getGroupRoomsSnapshot,
  GROUP_ROOM_DEFAULT_ROUNDS,
  GROUP_ROOM_MAX_PARTICIPANTS,
  GROUP_ROOM_MAX_ROUNDS,
  GROUP_ROOM_MIN_ROUNDS,
  isGroupRoomPassReply,
  normalizeParticipantHandle,
  parseRoomProjectKey,
  removeGroupRoomParticipant,
  resolveMentionedParticipants,
  setGroupRoomParticipantsPanelOpen,
  updateGroupRoom,
  updateGroupRoomParticipant,
  useGroupChatRoomsState,
  useGroupRoomParticipantsPanelOpen,
  useGroupRoomsStorageError,
  type GroupChatRoom,
  type GroupRoomExecutionMode,
  type GroupRoomMessage,
  type GroupRoomMessageAttachment,
  type GroupRoomMessageStatus,
  type GroupRoomMode,
  type GroupRoomParticipant,
} from "./orchestratorRooms";
import { dispatchOpenInSplitEvent } from "./panoramicDashboard.logic";

const ROUND_BUDGET_OPTIONS = [1, 2, 3, 4, 5, 6] as const;
const MAX_INLINE_PREVIEW_DATA_URL_CHARS = 36_000;
const SCROLL_PIN_THRESHOLD_PX = 48;

const ROOM_TIME_FORMATTERS: Record<UiLocale, Intl.DateTimeFormat> = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }),
  en: new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }),
};

function formatRoomMessageTime(iso: string, locale: UiLocale): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return ROOM_TIME_FORMATTERS[locale].format(parsed);
}

function formatBytesShort(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes}B`;
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)}KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)}MB`;
}

interface RoomDraftImageFile {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly signature: string;
  readonly previewUrl?: string | undefined;
}

interface RoomComposerDraft {
  readonly text: string;
  readonly files: readonly RoomDraftImageFile[];
}

const EMPTY_COMPOSER_DRAFT: RoomComposerDraft = Object.freeze({
  text: "",
  files: Object.freeze([]),
});

// Keeps high-res in-session previews for large images whose raw dataUrl exceeds localStorage cap.
const sessionAttachmentPreviewById = new Map<string, string>();

function hashBytesFnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < bytes.length; index += 1) {
    hash ^= bytes[index]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

async function computeFileContentSignature(file: File): Promise<string> {
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    return `${file.type}:${file.size}:${hashBytesFnv1a(bytes)}`;
  } catch {
    return `${file.type}:${file.size}:${file.lastModified}:${file.name}`;
  }
}

async function buildCompactImageThumbnail(dataUrl: string): Promise<string | undefined> {
  if (!dataUrl.startsWith("data:image/")) return undefined;
  if (dataUrl.length <= MAX_INLINE_PREVIEW_DATA_URL_CHARS) return dataUrl;
  if (typeof document === "undefined" || typeof Image === "undefined") return undefined;
  return new Promise<string | undefined>((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const maxEdge = 220;
        const scale = Math.min(1, maxEdge / Math.max(image.width || 1, image.height || 1));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
          resolve(undefined);
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", 0.72);
        resolve(compressed.length <= MAX_INLINE_PREVIEW_DATA_URL_CHARS ? compressed : undefined);
      } catch {
        resolve(undefined);
      }
    };
    image.onerror = () => resolve(undefined);
    image.src = dataUrl;
  });
}

async function prepareDraftImageFiles(rawFiles: readonly File[]): Promise<{
  readonly accepted: readonly RoomDraftImageFile[];
  readonly rejectedCount: number;
}> {
  const validFiles: File[] = [];
  let rejectedCount = 0;
  for (const file of rawFiles) {
    if (file.type.startsWith("image/") && file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
      validFiles.push(file);
    } else {
      rejectedCount += 1;
    }
  }
  const accepted = await Promise.all(
    validFiles.map(async (file): Promise<RoomDraftImageFile> => {
      const signature = await computeFileContentSignature(file);
      const previewUrl = await readFileAsDataUrl(file).catch(() => undefined);
      return {
        id: randomUUID(),
        file,
        name: file.name || "image.png",
        mimeType: file.type,
        sizeBytes: file.size,
        signature,
        ...(previewUrl ? { previewUrl } : {}),
      };
    }),
  );
  return { accepted, rejectedCount };
}

async function prepareUploadAndTimelineAttachments(
  draftFiles: readonly RoomDraftImageFile[],
): Promise<{
  readonly uploadAttachments: readonly UploadChatImageAttachment[];
  readonly messageAttachments: readonly GroupRoomMessageAttachment[];
} | null> {
  try {
    const uploadAttachments: UploadChatImageAttachment[] = [];
    const messageAttachments: GroupRoomMessageAttachment[] = [];
    for (const item of draftFiles) {
      const dataUrl = item.previewUrl ?? (await readFileAsDataUrl(item.file));
      const id = ChatAttachmentId.make(randomUUID());
      uploadAttachments.push({
        type: "image",
        id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        dataUrl,
      });
      sessionAttachmentPreviewById.set(id, dataUrl);
      const compactPreview = await buildCompactImageThumbnail(dataUrl);
      messageAttachments.push({
        id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        ...(compactPreview ? { previewDataUrl: compactPreview } : {}),
      });
    }
    return { uploadAttachments, messageAttachments };
  } catch {
    return null;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function readAssistantDetailRolePrompt(
  assistant: EnvironmentThreadShell,
  locale: UiLocale,
): { readonly rolePrompt: string; readonly hasFullProfile: boolean } {
  const detailState = appAtomRegistry.get(
    environmentThreadStateAtom(assistant.environmentId, assistant.id),
  );
  if (AsyncResult.isSuccess(detailState)) {
    const projection = Option.getOrNull(detailState.value.data);
    const fullProfile = projection?.thread.assistantProfile;
    if (fullProfile) {
      return {
        rolePrompt: buildAssistantRoomRolePrompt(fullProfile, locale),
        hasFullProfile: true,
      };
    }
  }
  const summary = assistant.assistantProfile;
  const presetInstructions = summary?.preset
    ? assistantPresetText(summary.preset, locale === "zh-CN" ? "zh" : "en").instructions
    : undefined;
  return {
    rolePrompt: buildAssistantRoomRolePrompt(
      {
        role: summary?.role,
        instructions: presetInstructions,
      },
      locale,
    ),
    hasFullProfile: false,
  };
}

function hydrateParticipantAssistantInstructions(params: {
  readonly roomId: string;
  readonly participantId: string;
  readonly initialRolePrompt: string;
  readonly assistant: EnvironmentThreadShell;
  readonly locale: UiLocale;
}): void {
  const { roomId, participantId, initialRolePrompt, assistant, locale } = params;
  const stateAtom = environmentThreadStateAtom(assistant.environmentId, assistant.id);
  let settled = false;
  let unsubscribe: (() => void) | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    unsubscribe?.();
  };

  unsubscribe = appAtomRegistry.subscribe(stateAtom, (nextState) => {
    if (settled || !AsyncResult.isSuccess(nextState)) return;
    const projection = Option.getOrNull(nextState.value.data);
    const fullProfile = projection?.thread.assistantProfile;
    if (!fullProfile) return;
    const richPrompt = buildAssistantRoomRolePrompt(fullProfile, locale);
    const liveMember = getGroupRoomsSnapshot()
      .rooms.find((room) => room.id === roomId)
      ?.participants.find((member) => member.id === participantId);
    if (
      liveMember &&
      liveMember.rolePrompt === initialRolePrompt &&
      richPrompt.length > 0 &&
      richPrompt !== liveMember.rolePrompt
    ) {
      updateGroupRoomParticipant(roomId, participantId, { rolePrompt: richPrompt });
    }
    cleanup();
  });

  timeoutId = setTimeout(cleanup, 3000);
}

function formatParticipantEffortLabel(
  options: readonly ProviderOptionSelection[] | undefined,
): string | null {
  if (!options || options.length === 0) return null;
  const priorityIds = new Set([
    "reasoningEffort",
    "effort",
    "thought_level",
    "variant",
    "thinking",
  ]);
  const primary = options.find((item) => priorityIds.has(item.id)) ?? options[0];
  if (!primary) return null;
  return typeof primary.value === "boolean"
    ? `${primary.id}: ${primary.value ? "on" : "off"}`
    : primary.value;
}

interface DiscussionContextMeta {
  readonly topic: string;
  readonly replies: readonly GroupRoomMessage[];
  readonly hasRealSummary: boolean;
}

function buildDiscussionMetaMap(messages: readonly GroupRoomMessage[]): {
  readonly byCompletionId: ReadonlyMap<string, DiscussionContextMeta>;
  readonly topicBySummaryId: ReadonlyMap<string, string>;
} {
  const byCompletionId = new Map<string, DiscussionContextMeta>();
  const topicBySummaryId = new Map<string, string>();
  let topic = "";
  let replies: GroupRoomMessage[] = [];
  let hasRealSummary = false;

  for (const message of messages) {
    if (message.role === "user") {
      topic = message.text;
      replies = [];
      hasRealSummary = false;
    } else if (message.role === "assistant" && message.kind === "summary") {
      hasRealSummary = true;
      topicBySummaryId.set(message.id, topic);
    } else if (
      message.role === "assistant" &&
      message.status === "done" &&
      message.isPass !== true &&
      message.text.trim().length > 0 &&
      !isGroupRoomPassReply(message.text)
    ) {
      replies.push(message);
    } else if (
      message.role === "system" &&
      (message.discussionCompleted ||
        (["en", "zh-CN"] as const).some(
          (loc) =>
            message.text ===
            orchestratorRoomsText("System budget finished notice", { max: message.round }, loc),
        ))
    ) {
      const finalRound = Math.max(0, ...replies.map((reply) => reply.round));
      byCompletionId.set(message.id, {
        topic,
        replies: replies.filter((reply) => reply.round === finalRound),
        hasRealSummary,
      });
    }
  }
  return { byCompletionId, topicBySummaryId };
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

interface MentionOptionItem {
  readonly key: string;
  readonly token: string;
  readonly label: string;
  readonly secondary?: string | undefined;
  readonly member?: GroupRoomParticipant | undefined;
}

export function GroupChatRoomsPage() {
  return <GroupChatRoomsContent />;
}

function GroupChatRoomsContent() {
  const assistantText = useAssistantText();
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

  const [roomOptionsOpen, setRoomOptionsOpen] = useState(false);
  const [roomPendingDelete, setRoomPendingDelete] = useState<GroupChatRoom | null>(null);
  const [confirmClearMessages, setConfirmClearMessages] = useState(false);

  // Participant add / edit state
  const [editingParticipantId, setEditingParticipantId] = useState<string | null>(null);
  const [memberName, setMemberName] = useState("");
  const [memberHandle, setMemberHandle] = useState("");
  const [memberModelKey, setMemberModelKey] = useState("");
  const [memberModelOptions, setMemberModelOptions] = useState<
    readonly ProviderOptionSelection[] | undefined
  >(undefined);
  const [memberRolePrompt, setMemberRolePrompt] = useState("");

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

  const defaultProject =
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
  const effectiveSelectedModelKey =
    memberModelKey.length > 0 && modelCatalog.some((option) => option.key === memberModelKey)
      ? memberModelKey
      : (modelCatalog[0]?.key ?? "");
  const selectedModelOption: ModelCatalogOption | undefined = modelCatalog.find(
    (option) => option.key === effectiveSelectedModelKey,
  );

  const isActiveRoomRunning = activeRoom !== null && activeRoomRun.isRunning;
  const speakingParticipants = new Set(
    activeRoom?.messages
      .filter((message) => message.role === "assistant" && message.status === "streaming")
      .map((message) => message.participantId),
  );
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

  const resetMemberForm = () => {
    setEditingParticipantId(null);
    setMemberName("");
    setMemberHandle("");
    setMemberModelKey("");
    setMemberModelOptions(undefined);
    setMemberRolePrompt("");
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

  const handleSelectModelForMember = (nextKey: string) => {
    setMemberModelKey(nextKey);
    setMemberModelOptions(undefined);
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
    setMemberModelOptions(member.modelOptions);
    setMemberRolePrompt(member.rolePrompt);
  };

  const handleSubmitParticipant = () => {
    if (!activeRoom) return;
    const picked = selectedModelOption;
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
        modelOptions: memberModelOptions ?? null,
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
      modelOptions: memberModelOptions,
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

  const handleAddAssistantParticipant = (assistant: EnvironmentThreadShell) => {
    if (!activeRoom) return;
    const profile = assistant.assistantProfile;
    if (!profile) return;
    const { rolePrompt, hasFullProfile } = readAssistantDetailRolePrompt(assistant, locale);
    const added = addGroupRoomParticipant(activeRoom.id, {
      name: assistant.title,
      handle: normalizeParticipantHandle(assistant.title),
      providerInstanceId: assistant.modelSelection.instanceId,
      model: assistant.modelSelection.model,
      modelOptions: assistant.modelSelection.options,
      assistantRef: {
        environmentId: assistant.environmentId,
        threadId: assistant.id,
      },
      rolePrompt,
    });
    if (added && !hasFullProfile) {
      hydrateParticipantAssistantInstructions({
        roomId: activeRoom.id,
        participantId: added.id,
        initialRolePrompt: added.rolePrompt,
        assistant,
        locale,
      });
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
      if (!member.assistantRef) return true;
      const assistant = threadShellByKey.get(
        `${member.assistantRef.environmentId}:${member.assistantRef.threadId}`,
      );
      return (
        assistant?.assistantProfile !== undefined &&
        assistant.assistantProfile.allowDelegation !== false &&
        !assistant.archivedAt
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
      attachments: uploadAttachments,
      messageAttachments,
      targetParticipants,
      hostParticipantId: roomHost?.id,
      locale,
    });
  };

  const handleContinueDiscussion = () => {
    if (!activeRoom || isActiveRoomRunning || preparingFiles) return;
    const latestTopic = activeRoom.messages.findLast((message) => message.role === "user");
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
    });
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
  const activeMentionQuery =
    !isActiveRoomRunning && mentionCaretPos !== null
      ? findActiveMentionQuery(composerText, mentionCaretPos)
      : null;
  const isMentionDismissed =
    activeMentionQuery !== null && mentionDismissedStart === activeMentionQuery.start;
  const mentionOptions: readonly MentionOptionItem[] = (() => {
    if (!activeRoom || activeMentionQuery === null || isMentionDismissed) return [];
    const q = activeMentionQuery.query.toLowerCase();
    const candidates: MentionOptionItem[] = [];
    if (q.length === 0 || GROUP_ROOM_ALL_MENTION_TOKENS.some((token) => token.includes(q))) {
      candidates.push({
        key: "__all__",
        token: "all",
        label: t("Mention all"),
      });
    }
    for (const member of activeRoom.participants) {
      if (
        q.length === 0 ||
        member.handle.toLowerCase().includes(q) ||
        member.name.toLowerCase().includes(q)
      ) {
        candidates.push({
          key: member.id,
          token: member.handle,
          label: member.name,
          secondary: `@${member.handle}`,
          member,
        });
      }
    }
    return candidates;
  })();
  const clampedMentionIndex =
    mentionOptions.length > 0
      ? ((mentionSelectedIndex % mentionOptions.length) + mentionOptions.length) %
        mentionOptions.length
      : 0;

  const applyMentionOption = (option: MentionOptionItem) => {
    if (!activeMentionQuery) return;
    const applied = applyMentionSuggestion(composerText, activeMentionQuery, option.token);
    setComposerText(applied.text);
    setMentionCaretPos(null);
    setMentionDismissedStart(null);
    setMentionSelectedIndex(0);
    const textarea = composerContainerRef.current?.querySelector<HTMLTextAreaElement>("textarea");
    if (textarea) {
      textarea.focus();
      requestAnimationFrame(() => {
        textarea.setSelectionRange(applied.caretPosition, applied.caretPosition);
      });
    }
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

  const latestDiscussion = activeRoom?.messages.findLast((message) => message.role === "user");
  const lastCompletion = activeRoom?.messages.findLast((message) =>
    discussionMeta.byCompletionId.has(message.id),
  );
  const summarized =
    !isActiveRoomRunning &&
    lastCompletion !== undefined &&
    lastCompletion.createdAt >= (latestDiscussion?.createdAt ?? "");
  const roundsRun = isActiveRoomRunning ? currentRound : (lastCompletion?.round ?? 0);
  const activeExecutionMode: GroupRoomExecutionMode = activeRoom?.executionMode ?? "readonly";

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
                          disabled={!activeRoom.messages.length || isActiveRoomRunning}
                          onClick={() => {
                            setRoomOptionsOpen(false);
                            setConfirmClearMessages(true);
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
                            setRoomPendingDelete(activeRoom);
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

              {/* Storage quota error notice */}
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
                        const effortLabel = formatParticipantEffortLabel(member.modelOptions);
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
                                      aria-label={t(
                                        member.muted === true ? "Unmute member" : "Mute member",
                                      )}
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
                              onClick={() => handleAddAssistantParticipant(assistant)}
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
                            <div className="flex min-w-0 items-center gap-1">
                              <div className="min-w-0 flex-1">
                                <Select
                                  value={effectiveSelectedModelKey}
                                  onValueChange={(value) => {
                                    if (typeof value === "string")
                                      handleSelectModelForMember(value);
                                  }}
                                  disabled={isActiveRoomRunning}
                                >
                                  <SelectTrigger
                                    size="compact"
                                    className="w-full min-w-0"
                                    aria-label={t("Select model")}
                                  >
                                    <SelectValue>
                                      {selectedModelOption
                                        ? `${selectedModelOption.providerName} · ${selectedModelOption.modelName}`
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
                              {selectedModelOption ? (
                                <TraitsPicker
                                  size="xs"
                                  provider={selectedModelOption.driverKind}
                                  instanceId={selectedModelOption.providerInstanceId}
                                  models={selectedModelOption.providerModels}
                                  model={selectedModelOption.model}
                                  modelOptions={memberModelOptions ?? []}
                                  disabled={isActiveRoomRunning}
                                  allowPromptInjectedEffort={false}
                                  onModelOptionsChange={(nextOptions) =>
                                    setMemberModelOptions(nextOptions)
                                  }
                                />
                              ) : null}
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
              <div
                ref={timelineScrollRef}
                onScroll={handleTimelineScroll}
                className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5.5 py-4 scrollbar-gutter-both"
              >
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
                        const completion = discussionMeta.byCompletionId.get(message.id);
                        if (completion) {
                          if (completion.hasRealSummary) {
                            return (
                              <div
                                key={message.id}
                                role="status"
                                className="flex flex-col items-center gap-1 py-1 text-center"
                              >
                                <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                                  {t("Discussion complete")} ·{" "}
                                  {t("{count} rounds", { count: message.round })}
                                </span>
                                {message.text ? (
                                  <span className="text-2xs text-muted-foreground">
                                    {message.text}
                                  </span>
                                ) : null}
                              </div>
                            );
                          }
                          const fallbackConclusionText = completion.replies
                            .map((reply) => `${reply.authorName}\n${reply.text}`)
                            .join("\n\n");
                          return (
                            <article key={message.id} className="ml-8 grid gap-2">
                              <div className="mx-auto rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                                {t("Discussion complete")}
                              </div>
                              <section className="rounded-lg border border-border bg-background">
                                <footer className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                  <span className="text-xs text-muted-foreground">
                                    {t("Participants count", { count: completion.replies.length })}{" "}
                                    · {t("{count} rounds", { count: message.round })}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {completion.replies.length > 0 ? (
                                      <>
                                        <Button
                                          size="xs"
                                          variant="ghost"
                                          disabled={
                                            isActiveRoomRunning ||
                                            !activeProject ||
                                            !activeEnvironmentOnline ||
                                            !activeEnvironmentOperable
                                          }
                                          onClick={() => handleGenerateSummary()}
                                        >
                                          <FileTextIcon aria-hidden />
                                          {t("Generate summary")}
                                        </Button>
                                        <Button
                                          size="xs"
                                          variant="ghost"
                                          onClick={() =>
                                            void handleCopySummaryMarkdown(fallbackConclusionText)
                                          }
                                        >
                                          <CopyIcon aria-hidden />
                                          {t("Copy markdown")}
                                        </Button>
                                        <Button
                                          size="xs"
                                          variant="outline"
                                          disabled={
                                            !activeProject ||
                                            !activeEnvironmentOnline ||
                                            !activeEnvironmentOperable
                                          }
                                          onClick={() =>
                                            handleCreateTaskFromConclusion(
                                              completion.topic,
                                              fallbackConclusionText,
                                            )
                                          }
                                        >
                                          <ListTodoIcon aria-hidden />
                                          {t("Create task from conclusion")}
                                        </Button>
                                      </>
                                    ) : null}
                                  </div>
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
                                <span>{formatRoomMessageTime(message.createdAt, locale)}</span>
                              </div>
                              <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed">
                                {message.text}
                              </p>
                              {message.attachments && message.attachments.length > 0 ? (
                                <div className="mt-2 flex flex-wrap gap-2">
                                  {message.attachments.map((attachment) => {
                                    const previewSrc =
                                      attachment.previewDataUrl ??
                                      sessionAttachmentPreviewById.get(attachment.id);
                                    return (
                                      <figure
                                        key={attachment.id}
                                        className="flex items-center gap-2 overflow-hidden rounded-md border border-border/70 bg-background/80 p-1.5 text-2xs text-muted-foreground"
                                      >
                                        {previewSrc ? (
                                          <img
                                            src={previewSrc}
                                            alt={attachment.name}
                                            className="size-10 shrink-0 rounded object-cover"
                                          />
                                        ) : (
                                          <span className="grid size-10 shrink-0 place-items-center rounded bg-muted">
                                            <ImageIcon aria-hidden className="size-4" />
                                          </span>
                                        )}
                                        <figcaption className="min-w-0">
                                          <span className="block max-w-36 truncate font-medium text-foreground">
                                            {attachment.name}
                                          </span>
                                          <span>{formatBytesShort(attachment.sizeBytes)}</span>
                                        </figcaption>
                                      </figure>
                                    );
                                  })}
                                </div>
                              ) : null}
                            </article>
                          </div>
                        );
                      }

                      const badge = statusBadgeMeta(message.status);
                      const displayedText = liveReplyByMessageId[message.id] ?? message.text;
                      const pendingRequests = pendingRequestsByMessageId[message.id];
                      const participantAlive =
                        message.participantId !== undefined &&
                        activeRoom.participants.some(
                          (member) => member.id === message.participantId,
                        );
                      const canRetryThisMessage =
                        (message.status === "error" || message.status === "aborted") &&
                        participantAlive &&
                        !isActiveRoomRunning &&
                        activeProject !== null &&
                        activeEnvironmentOnline &&
                        activeEnvironmentOperable;

                      // Real host structured summary card
                      if (message.kind === "summary") {
                        const summaryTopic =
                          discussionMeta.topicBySummaryId.get(message.id) ??
                          latestDiscussion?.text ??
                          "";
                        return (
                          <article key={message.id} className="ml-8 grid gap-2">
                            <section
                              aria-label={t("Discussion summary")}
                              className="rounded-lg border border-primary/30 bg-background"
                            >
                              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <FileTextIcon
                                    aria-hidden
                                    className="size-3.5 shrink-0 text-primary"
                                  />
                                  <h3 className="text-stardust-body font-semibold text-foreground">
                                    {t("Discussion summary")}
                                  </h3>
                                  <Badge size="sm" variant="info">
                                    {t("Host summary badge")}
                                  </Badge>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {message.authorName}
                                    {message.model ? ` · ${shortModelName(message.model)}` : ""}
                                  </span>
                                  {message.status !== "done" ? (
                                    <Badge size="sm" variant={badge.variant}>
                                      {t(badge.labelKey)}
                                    </Badge>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <span className="text-xs text-muted-foreground">
                                    {t("{count} rounds", { count: message.round })}
                                  </span>
                                  {message.threadRef ? (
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
                                  ) : null}
                                </div>
                              </header>

                              <div className="grid gap-2 px-3 py-2.5 text-stardust-body">
                                {displayedText.length > 0 ? (
                                  <ChatMarkdown
                                    text={displayedText}
                                    isStreaming={message.status === "streaming"}
                                    streamingId={message.id}
                                    cwd={activeProject?.workspaceRoot}
                                    {...(activeProject?.environmentId
                                      ? { environmentId: activeProject.environmentId }
                                      : {})}
                                  />
                                ) : message.status === "streaming" ||
                                  message.status === "pending" ? (
                                  <p className="text-xs text-muted-foreground">
                                    {t("Generating summary")}
                                  </p>
                                ) : null}
                                {pendingRequests ? (
                                  <GroupRoomInlinePendingRequests pending={pendingRequests} t={t} />
                                ) : null}
                                {message.error ? (
                                  <p className="break-words rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-2xs text-destructive">
                                    {message.error}
                                  </p>
                                ) : null}
                              </div>

                              <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-3 py-1.5">
                                <span className="text-xs text-muted-foreground">
                                  {formatRoomMessageTime(message.updatedAt, locale)}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {canRetryThisMessage ? (
                                    <Button
                                      size="xs"
                                      variant="outline"
                                      onClick={() => handleGenerateSummary(message.id)}
                                    >
                                      <RotateCcwIcon aria-hidden />
                                      {t("Retry summary")}
                                    </Button>
                                  ) : null}
                                  {displayedText.length > 0 && message.status === "done" ? (
                                    <>
                                      <Button
                                        size="xs"
                                        variant="ghost"
                                        onClick={() =>
                                          void handleCopySummaryMarkdown(displayedText)
                                        }
                                      >
                                        <CopyIcon aria-hidden />
                                        {t("Copy markdown")}
                                      </Button>
                                      <Button
                                        size="xs"
                                        variant="outline"
                                        disabled={
                                          !activeProject ||
                                          !activeEnvironmentOnline ||
                                          !activeEnvironmentOperable
                                        }
                                        onClick={() =>
                                          handleCreateTaskFromConclusion(
                                            summaryTopic,
                                            displayedText,
                                          )
                                        }
                                      >
                                        <ListTodoIcon aria-hidden />
                                        {t("Create task from conclusion")}
                                      </Button>
                                    </>
                                  ) : null}
                                </div>
                              </footer>
                            </section>
                          </article>
                        );
                      }

                      // Quiet collapsed display for pure [PASS] early-stop responses
                      const isPassMessage =
                        message.isPass === true ||
                        (message.status === "done" && isGroupRoomPassReply(displayedText));
                      if (isPassMessage) {
                        return (
                          <article
                            key={message.id}
                            data-group-room-pass-message={message.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/35 px-3 py-1.5 text-xs text-muted-foreground"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <AssistantAvatar
                                preset={roomMemberAvatar(
                                  activeRoom.participants.find(
                                    ({ id }) => id === message.participantId,
                                  ),
                                )}
                                seed={message.participantId ?? message.authorName}
                                size="sm"
                                className="size-5"
                              />
                              <span className="truncate font-medium text-foreground">
                                {message.authorName}
                              </span>
                              <span>· {t("Pass reply label")}</span>
                              <span className="text-2xs">
                                ({t("Round badge", { round: message.round })})
                              </span>
                            </div>
                            {message.threadRef ? (
                              <Button
                                size="xs"
                                variant="ghost-muted"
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
                            ) : null}
                          </article>
                        );
                      }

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
                                  {message.model ? `${shortModelName(message.model)} · ` : ""}
                                  {formatRoomMessageTime(message.createdAt, locale)}
                                </span>
                                {message.status !== "done" ? (
                                  <Badge size="sm" variant={badge.variant}>
                                    {t(badge.labelKey)}
                                  </Badge>
                                ) : null}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {canRetryThisMessage ? (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() => handleRetryMessage(message.id)}
                                >
                                  <RotateCcwIcon aria-hidden />
                                  {t("Retry member")}
                                </Button>
                              ) : null}
                              {message.threadRef ? (
                                <>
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
                                </>
                              ) : null}
                            </div>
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
                            <p className="ml-8 text-2xs text-muted-foreground">
                              {t(badge.labelKey)}…
                            </p>
                          ) : null}

                          {pendingRequests ? (
                            <GroupRoomInlinePendingRequests pending={pendingRequests} t={t} />
                          ) : null}

                          {message.error ? (
                            <p className="ml-8 break-words rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-2xs text-destructive">
                              {message.error}
                            </p>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>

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

              <div className="relative mx-5.5 mb-4 flex shrink-0 flex-col gap-1 rounded-lg border border-border bg-background/45 px-2 py-1.5">
                {/* Inline @mention autocomplete listbox */}
                {mentionOptions.length > 0 ? (
                  <div
                    role="listbox"
                    aria-label={t("Mention menu label")}
                    className="absolute right-0 bottom-full left-0 z-20 mb-1.5 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md"
                  >
                    {mentionOptions.map((option, index) => {
                      const active = index === clampedMentionIndex;
                      return (
                        <button
                          key={option.key}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseDown={(event) => {
                            event.preventDefault();
                            applyMentionOption(option);
                          }}
                          onMouseEnter={() => setMentionSelectedIndex(index)}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "bg-accent text-accent-foreground"
                              : "text-popover-foreground hover:bg-accent/60",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {option.member ? (
                              <AssistantAvatar
                                preset={roomMemberAvatar(option.member)}
                                seed={option.member.id}
                                size="sm"
                                className="size-5"
                              />
                            ) : (
                              <AtSignIcon aria-hidden className="size-3.5 text-muted-foreground" />
                            )}
                            <span className="truncate font-medium">{option.label}</span>
                          </span>
                          {option.secondary ? (
                            <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                              {option.secondary}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div
                  ref={composerContainerRef}
                  className="text-stardust-body [&_textarea]:resize-none"
                  onFocusCapture={() => {
                    if (activeRoomId !== null) markActiveComposerTarget(`rooms:${activeRoomId}`);
                  }}
                >
                  <Textarea
                    unstyled
                    size="sm"
                    rows={2}
                    value={composerText}
                    disabled={isActiveRoomRunning}
                    onChange={(event) => {
                      const nextValue = event.currentTarget.value;
                      const nextCaret = event.currentTarget.selectionStart ?? nextValue.length;
                      setComposerText(nextValue);
                      setMentionCaretPos(nextCaret);
                      setMentionSelectedIndex(0);
                      setMentionDismissedStart(null);
                    }}
                    onClick={(event) => {
                      setMentionCaretPos(event.currentTarget.selectionStart ?? composerText.length);
                    }}
                    onKeyUp={(event) => {
                      if (
                        event.key === "ArrowDown" ||
                        event.key === "ArrowUp" ||
                        event.key === "Enter" ||
                        event.key === "Tab" ||
                        event.key === "Escape"
                      ) {
                        return;
                      }
                      setMentionCaretPos(event.currentTarget.selectionStart ?? composerText.length);
                    }}
                    onPaste={(event) => {
                      const pastedImages: File[] = [];
                      for (const item of Array.from(event.clipboardData?.items ?? [])) {
                        if (item.kind === "file" && item.type.startsWith("image/")) {
                          const file = item.getAsFile();
                          if (file) pastedImages.push(file);
                        }
                      }
                      if (pastedImages.length > 0) {
                        event.preventDefault();
                        void handleAttachFiles(pastedImages);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (mentionOptions.length > 0) {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setMentionSelectedIndex((prev) => prev + 1);
                          return;
                        }
                        if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setMentionSelectedIndex((prev) => prev - 1);
                          return;
                        }
                        if (
                          (event.key === "Enter" && !event.ctrlKey && !event.metaKey) ||
                          event.key === "Tab"
                        ) {
                          event.preventDefault();
                          const chosen = mentionOptions[clampedMentionIndex];
                          if (chosen) applyMentionOption(chosen);
                          return;
                        }
                        if (event.key === "Escape") {
                          event.preventDefault();
                          if (activeMentionQuery) {
                            setMentionDismissedStart(activeMentionQuery.start);
                          }
                          return;
                        }
                      }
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
                  <div className="flex flex-wrap gap-1.5 px-2">
                    {files.map((item) => (
                      <div
                        key={item.id}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/50 py-0.5 pr-1 pl-1.5 text-2xs"
                      >
                        {item.previewUrl ? (
                          <img
                            src={item.previewUrl}
                            alt={item.name}
                            className="size-5 shrink-0 rounded object-cover"
                          />
                        ) : null}
                        <span className="max-w-32 truncate">{item.name}</span>
                        <Button
                          size="icon-micro"
                          variant="ghost-muted"
                          aria-label={t("Remove image", { name: item.name })}
                          disabled={preparingFiles}
                          onClick={() =>
                            updateRoomDraft(activeRoomId, (draft) => ({
                              ...draft,
                              files: draft.files.filter((candidate) => candidate.id !== item.id),
                            }))
                          }
                        >
                          <XIcon aria-hidden />
                        </Button>
                      </div>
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
                      const picked = Array.from(event.currentTarget.files ?? []);
                      event.currentTarget.value = "";
                      void handleAttachFiles(picked);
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
