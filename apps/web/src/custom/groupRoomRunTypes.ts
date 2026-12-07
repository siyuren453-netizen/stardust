import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  ScopedThreadRef,
  ServerConfig,
  ThreadId,
  UploadChatImageAttachment,
} from "@t3tools/contracts";
import type { AsyncResult } from "effect/reactivity";
import type { UiLocale } from "~/i18n";
import type { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../types";
import type {
  GroupChatRoom,
  GroupRoomMessageAttachment,
  GroupRoomParticipant,
} from "./orchestratorRooms";

export interface GroupRoomMessagePendingRequests {
  readonly threadRef: ScopedThreadRef;
  readonly approvals: readonly ThreadPendingApproval[];
  readonly userInputs: readonly ThreadPendingUserInput[];
}

export interface GroupRoomRunSnapshot {
  readonly roomId: string | null;
  readonly isRunning: boolean;
  readonly stopping: boolean;
  readonly currentRound: number;
  readonly inProgressMessageIds: readonly string[];
  readonly liveReplyByMessageId: Readonly<Record<string, string>>;
  readonly pendingRequestsByMessageId: Readonly<Record<string, GroupRoomMessagePendingRequests>>;
}

export interface StartGroupRoomRunInput {
  readonly files?: readonly import("./groupRoomAttachments").RoomDraftImageFile[];
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly userMessage: string;
  readonly maxRounds?: number | undefined;
  readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
  readonly messageAttachments?: readonly GroupRoomMessageAttachment[] | undefined;
  readonly targetParticipants: readonly GroupRoomParticipant[];
  readonly hostParticipantId?: string | undefined;
  readonly autoSummary?: boolean | undefined;
  readonly locale: UiLocale;
}

export interface ContinueGroupRoomRunInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly targetParticipants: readonly GroupRoomParticipant[];
  readonly hostParticipantId?: string | undefined;
  readonly autoSummary?: boolean | undefined;
  readonly locale: UiLocale;
}

export interface RetryGroupRoomMessageInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly messageId: string;
  readonly locale: UiLocale;
}

export interface SummarizeGroupRoomInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly hostParticipantId?: string | undefined;
  readonly retryMessageId?: string | undefined;
  readonly locale: UiLocale;
}

export interface StopGroupRoomRunOptions {
  readonly appendAbortNotice?: boolean | undefined;
  readonly locale?: UiLocale | undefined;
  readonly resetAfterStop?: boolean | undefined;
}

export interface StartParticipantTurnInput {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly threadId: ThreadId;
    readonly message: {
      readonly messageId: MessageId;
      readonly role: "user";
      readonly text: string;
      readonly attachments: readonly UploadChatImageAttachment[];
    };
    readonly modelSelection: ModelSelection;
    readonly titleSeed: string;
    readonly runtimeMode:
      | typeof DEFAULT_RUNTIME_MODE
      | "approval-required"
      | "auto-accept-edits"
      | "auto"
      | "full-access";
    readonly interactionMode: typeof DEFAULT_INTERACTION_MODE;
    readonly bootstrap?: {
      readonly createThread: {
        readonly projectId: EnvironmentProject["id"];
        readonly title: string;
        readonly modelSelection: ModelSelection;
        readonly runtimeMode:
          | typeof DEFAULT_RUNTIME_MODE
          | "approval-required"
          | "auto-accept-edits"
          | "auto"
          | "full-access";
        readonly interactionMode: typeof DEFAULT_INTERACTION_MODE;
        readonly branch: null;
        readonly worktreePath: null;
        readonly createdAt: string;
      };
    };
    readonly createdAt: string;
  };
}

export type StartParticipantTurnOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly error?: string | undefined };

export interface GroupRoomRunManagerDeps {
  readonly idleTimeoutMs?: number | undefined;
  readonly maxDurationMs?: number | undefined;
  readonly parallelSoftTimeoutMs?: number | undefined;
  readonly newThreadId?: (() => ThreadId) | undefined;
  readonly newMessageId?: (() => MessageId) | undefined;
  readonly readThreadShell?: ((ref: ScopedThreadRef) => EnvironmentThreadShell | null) | undefined;
  readonly getServerConfig?:
    | ((environmentId: EnvironmentId) => ServerConfig | undefined)
    | undefined;
  readonly startTurn?:
    | ((payload: StartParticipantTurnInput) => Promise<StartParticipantTurnOutcome>)
    | undefined;
  readonly interruptThread?: ((ref: ScopedThreadRef) => Promise<unknown>) | undefined;
  readonly subscribeThreadState?:
    | ((
        environmentId: EnvironmentId,
        threadId: ThreadId,
        listener: (state: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => void,
      ) => () => void)
    | undefined;
  readonly getThreadState?:
    | ((
        environmentId: EnvironmentId,
        threadId: ThreadId,
      ) => AsyncResult.AsyncResult<EnvironmentThreadState, unknown>)
    | undefined;
  readonly subscribeConnectedEnvironments?:
    | ((listener: (connectedIds: ReadonlyArray<EnvironmentId>) => void) => () => void)
    | undefined;
  readonly getConnectedEnvironments?: (() => ReadonlyArray<EnvironmentId>) | undefined;
}

export interface GroupRoomRunManager {
  readonly getRoomSnapshot: (roomId: string | null) => GroupRoomRunSnapshot;
  readonly subscribe: (listener: () => void, roomId?: string | null) => () => void;
  readonly startRoomRun: (input: StartGroupRoomRunInput) => Promise<void>;
  readonly continueRoomRun: (input: ContinueGroupRoomRunInput) => Promise<void>;
  readonly retryParticipantMessage: (input: RetryGroupRoomMessageInput) => Promise<void>;
  readonly summarizeRoom: (input: SummarizeGroupRoomInput) => Promise<void>;
  readonly stopRoom: (roomId: string, options?: StopGroupRoomRunOptions) => Promise<boolean>;
  readonly resetIdleRoom: (roomId: string) => void;
  readonly reconcileRoomAfterReload: (roomId: string, locale: UiLocale) => void;
}
