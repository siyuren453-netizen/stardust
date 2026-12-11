import {
  AssetCreateUrlResult,
  AttachmentCreateUploadUrlInput,
  AttachmentCreateUploadUrlResult,
  AuthAccessStreamEvent,
  ChatAttachmentId,
  IssueListResult,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ArchivedShellSnapshot,
  OrchestrationV2Command,
  OrchestrationV2DispatchCommandResult,
  OrchestrationV2ForceStopThreadResult,
  OrchestrationV2GetTurnItemResult,
  OrchestrationV2OlderSettledThreadsPage,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadFamily,
  OrchestrationV2ThreadLaunchInput,
  OrchestrationV2ThreadLaunchResult,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadStreamItem,
  PHONE_LOCAL_WS_ORIGIN,
  PersistChatAttachmentsInput,
  PersistChatAttachmentsResult,
  PullRequestListResult,
  ServerConfig,
  ServerConfigStreamEvent,
  ServerLifecycleStreamEvent,
  ServerSettings,
  ThreadId,
  TurnItemId,
  WS_METHODS,
  WorkflowCounts,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

import {
  createLocalAttachmentUploadSlot,
  deleteLocalAttachment,
  ensureLocalAttachmentLoaded,
  storeLocalAttachment,
} from "./phoneLocalAttachments";
import {
  buildPhoneLocalEnvironmentDescriptor,
  buildPhoneLocalServerConfig,
  buildPhoneLocalServerSettings,
  dispatchPhoneLocalCommand,
  ensurePhoneLocalInitialized,
  forceStopPhoneLocalThread,
  getPhoneLocalArchivedShellSnapshot,
  getPhoneLocalShellSnapshot,
  getPhoneLocalThreadDetailSnapshot,
  getPhoneLocalThreadProjection,
  getPhoneLocalThreadTitles,
  getPhoneLocalTurnItem,
  launchPhoneLocalThread,
  PHONE_LOCAL_WORKSPACE_ROOT,
  subscribePhoneLocalServerConfig,
  subscribePhoneLocalShell,
  subscribePhoneLocalThread,
} from "./phoneLocalRuntime";
import {
  listPhoneLocalWorkspaceEntries,
  readPhoneLocalWorkspaceFile,
  writePhoneLocalWorkspaceFile,
} from "./phoneLocalTools";

const encodeServerConfig = Schema.encodeSync(ServerConfig);
const encodeServerConfigStreamEvent = Schema.encodeSync(ServerConfigStreamEvent);
const encodeServerLifecycleEvent = Schema.encodeSync(ServerLifecycleStreamEvent);
const encodeServerSettings = Schema.encodeSync(ServerSettings);
const encodeAuthAccessEvent = Schema.encodeSync(AuthAccessStreamEvent);
const encodeShellStreamItem = Schema.encodeSync(OrchestrationV2ShellStreamItem);
const encodeThreadStreamItem = Schema.encodeSync(OrchestrationV2ThreadStreamItem);
const encodeThreadProjection = Schema.encodeSync(OrchestrationV2ThreadProjection);
const encodeArchivedShellSnapshot = Schema.encodeSync(OrchestrationV2ArchivedShellSnapshot);
const encodeThreadFamily = Schema.encodeSync(OrchestrationV2ThreadFamily);
const encodeOlderSettledPage = Schema.encodeSync(OrchestrationV2OlderSettledThreadsPage);
const encodeThreadLaunchResult = Schema.encodeSync(OrchestrationV2ThreadLaunchResult);
const encodeDispatchCommandResult = Schema.encodeSync(OrchestrationV2DispatchCommandResult);
const encodeForceStopResult = Schema.encodeSync(OrchestrationV2ForceStopThreadResult);
const encodeGetTurnItemResult = Schema.encodeSync(OrchestrationV2GetTurnItemResult);
const encodeIssueListResult = Schema.encodeSync(IssueListResult);
const encodePullRequestListResult = Schema.encodeSync(PullRequestListResult);
const encodeWorkflowCounts = Schema.encodeSync(WorkflowCounts);
const encodeAttachmentCreateUploadUrlResult = Schema.encodeSync(AttachmentCreateUploadUrlResult);
const encodePersistChatAttachmentsResult = Schema.encodeSync(PersistChatAttachmentsResult);
const encodeAssetCreateUrlResult = Schema.encodeSync(AssetCreateUrlResult);

const decodeCommand = Schema.decodeUnknownSync(OrchestrationV2Command);
const decodeLaunchInput = Schema.decodeUnknownSync(OrchestrationV2ThreadLaunchInput);
const decodeAttachmentCreateUploadUrlInput = Schema.decodeUnknownSync(
  AttachmentCreateUploadUrlInput,
);
const decodePersistChatAttachmentsInput = Schema.decodeUnknownSync(PersistChatAttachmentsInput);

type SocketEventType = "open" | "message" | "close" | "error";
type SocketEvent = {
  readonly code?: number;
  readonly data?: unknown;
  readonly reason?: string;
  readonly type: SocketEventType;
};
type SocketListener = (event: SocketEvent) => void;

type RequestIdValue = string | number;

interface IncomingRpcRequest {
  readonly _tag: "Request";
  readonly id: RequestIdValue;
  readonly tag: string;
  readonly payload: unknown;
  readonly discard?: true;
}

export function isPhoneLocalWebSocketUrl(url: string): boolean {
  return url === PHONE_LOCAL_WS_ORIGIN || url.startsWith(`${PHONE_LOCAL_WS_ORIGIN}/`);
}

export class PhoneLocalWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState: number = PhoneLocalWebSocket.CONNECTING;
  private readonly listeners = new Map<SocketEventType, Set<SocketListener>>();
  private readonly streamDisposers = new Map<string, () => void>();
  private openTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(url: string) {
    this.url = url;
    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      if (this.readyState !== PhoneLocalWebSocket.CONNECTING) return;
      this.readyState = PhoneLocalWebSocket.OPEN;
      this.emit("open", { type: "open" });
    }, 0);
  }

  addEventListener(type: SocketEventType, listener: SocketListener): void {
    const set = this.listeners.get(type) ?? new Set<SocketListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: SocketEventType, listener: SocketListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | Uint8Array): void {
    if (this.readyState !== PhoneLocalWebSocket.OPEN) return;
    const text = typeof data === "string" ? data : new TextDecoder().decode(data);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const frames = Array.isArray(parsed) ? parsed : [parsed];
    for (const frame of frames) {
      this.handleFrame(frame);
    }
  }

  close(code = 1000, reason = ""): void {
    if (this.openTimer !== null) {
      clearTimeout(this.openTimer);
      this.openTimer = null;
    }
    if (this.readyState === PhoneLocalWebSocket.CLOSED) return;
    this.readyState = PhoneLocalWebSocket.CLOSED;
    for (const dispose of this.streamDisposers.values()) {
      dispose();
    }
    this.streamDisposers.clear();
    this.emit("close", { type: "close", code, reason });
  }

  private emit(type: SocketEventType, event: SocketEvent): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of Array.from(set)) {
      listener(event);
    }
  }

  private sendFrame(frame: unknown): void {
    if (this.readyState !== PhoneLocalWebSocket.OPEN) return;
    this.emit("message", { type: "message", data: JSON.stringify(frame) });
  }

  private sendChunk(requestId: RequestIdValue, values: ReadonlyArray<unknown>): void {
    if (values.length === 0) return;
    this.sendFrame({ _tag: "Chunk", requestId, values });
  }

  private sendSuccess(requestId: RequestIdValue, value: unknown): void {
    this.sendFrame({
      _tag: "Exit",
      requestId,
      exit: { _tag: "Success", value },
    });
  }

  private sendDefect(requestId: RequestIdValue, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.sendFrame({
      _tag: "Exit",
      requestId,
      exit: {
        _tag: "Failure",
        cause: [{ _tag: "Die", defect: { name: "PhoneLocalError", message } }],
      },
    });
  }

  private registerStream(requestId: RequestIdValue, dispose: () => void): void {
    const key = String(requestId);
    this.streamDisposers.get(key)?.();
    this.streamDisposers.set(key, dispose);
  }

  private handleFrame(frame: unknown): void {
    if (!frame || typeof frame !== "object" || !("_tag" in frame)) return;
    const tag = (frame as { readonly _tag: unknown })._tag;
    if (tag === "Ping") {
      this.sendFrame({ _tag: "Pong" });
      return;
    }
    if (tag === "Interrupt") {
      const requestId = (frame as { readonly requestId?: RequestIdValue }).requestId;
      if (requestId !== undefined) {
        const key = String(requestId);
        this.streamDisposers.get(key)?.();
        this.streamDisposers.delete(key);
      }
      return;
    }
    if (tag === "Request") {
      const req = frame as IncomingRpcRequest;
      void this.handleRequest(req).catch((error) => {
        this.sendDefect(req.id, error);
      });
    }
  }

  private async handleRequest(req: IncomingRpcRequest): Promise<void> {
    if (req.discard) {
      this.sendSuccess(req.id, undefined);
      return;
    }

    await ensurePhoneLocalInitialized();
    const payload =
      req.payload && typeof req.payload === "object"
        ? (req.payload as Record<string, unknown>)
        : {};

    switch (req.tag) {
      case WS_METHODS.serverProbe: {
        this.sendSuccess(req.id, { serverTime: new Date().toISOString() });
        return;
      }

      case WS_METHODS.serverGetConfig: {
        this.sendSuccess(req.id, encodeServerConfig(buildPhoneLocalServerConfig()));
        return;
      }

      case WS_METHODS.serverGetSettings: {
        this.sendSuccess(req.id, encodeServerSettings(buildPhoneLocalServerSettings()));
        return;
      }

      case WS_METHODS.serverUpdateSettings: {
        this.sendDefect(
          req.id,
          new Error("Updating server settings is not supported on phone-local runtime."),
        );
        return;
      }

      case WS_METHODS.serverRefreshProviders: {
        const config = buildPhoneLocalServerConfig();
        this.sendSuccess(req.id, { providers: encodeServerConfig(config).providers });
        return;
      }

      case WS_METHODS.serverReportClientActivity: {
        this.sendSuccess(req.id, undefined);
        return;
      }

      case WS_METHODS.subscribeServerConfig: {
        const initialEvent: ServerConfigStreamEvent = {
          version: 1,
          type: "snapshot",
          config: buildPhoneLocalServerConfig(),
        };
        this.sendChunk(req.id, [encodeServerConfigStreamEvent(initialEvent)]);
        const unsubscribe = subscribePhoneLocalServerConfig((event) => {
          this.sendChunk(req.id, [encodeServerConfigStreamEvent(event)]);
        });
        this.registerStream(req.id, unsubscribe);
        return;
      }

      case WS_METHODS.subscribeServerLifecycle: {
        const descriptor = buildPhoneLocalEnvironmentDescriptor();
        const welcome: ServerLifecycleStreamEvent = {
          version: 1,
          sequence: 1,
          type: "welcome",
          payload: {
            environment: descriptor,
            cwd: PHONE_LOCAL_WORKSPACE_ROOT,
            projectName: "手机本机",
            bootstrapStatus: "complete",
          },
        };
        const ready: ServerLifecycleStreamEvent = {
          version: 1,
          sequence: 2,
          type: "ready",
          payload: {
            at: new Date().toISOString(),
            environment: descriptor,
          },
        };
        this.sendChunk(req.id, [
          encodeServerLifecycleEvent(welcome),
          encodeServerLifecycleEvent(ready),
        ]);
        this.registerStream(req.id, () => {});
        return;
      }

      case WS_METHODS.subscribeAuthAccess: {
        const snapshot: AuthAccessStreamEvent = {
          version: 1,
          revision: 1,
          type: "snapshot",
          payload: {
            pairingLinks: [],
            clientSessions: [],
            connectDevices: [],
          },
        };
        this.sendChunk(req.id, [encodeAuthAccessEvent(snapshot)]);
        this.registerStream(req.id, () => {});
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.subscribeShell: {
        const snapshot = await getPhoneLocalShellSnapshot();
        const items: OrchestrationV2ShellStreamItem[] = [
          { kind: "snapshot", snapshot },
          { kind: "synchronized" },
        ];
        this.sendChunk(
          req.id,
          items.map((item) => encodeShellStreamItem(item)),
        );
        const unsubscribe = subscribePhoneLocalShell((item) => {
          this.sendChunk(req.id, [encodeShellStreamItem(item)]);
        });
        this.registerStream(req.id, unsubscribe);
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.subscribeThread: {
        const threadId = ThreadId.make(String(payload.threadId ?? ""));
        const detail = await getPhoneLocalThreadDetailSnapshot(threadId);
        const initialItems: OrchestrationV2ThreadStreamItem[] = detail
          ? [
              {
                kind: "snapshot",
                snapshotSequence: detail.snapshotSequence,
                projection: detail.projection,
                historyCursor: null,
                hasMoreHistory: false,
                latestLocalTurnOrdinal: detail.latestLocalTurnOrdinal ?? null,
              },
              { kind: "synchronized" },
            ]
          : [{ kind: "synchronized" }];
        this.sendChunk(
          req.id,
          initialItems.map((item) => encodeThreadStreamItem(item)),
        );
        const unsubscribe = subscribePhoneLocalThread(threadId, (item) => {
          this.sendChunk(req.id, [encodeThreadStreamItem(item)]);
        });
        this.registerStream(req.id, unsubscribe);
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.launchThread: {
        const input = decodeLaunchInput(req.payload);
        const result = await launchPhoneLocalThread(input);
        this.sendSuccess(req.id, encodeThreadLaunchResult(result));
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.dispatchCommand: {
        const command = decodeCommand(req.payload);
        const result = await dispatchPhoneLocalCommand(command);
        this.sendSuccess(req.id, encodeDispatchCommandResult(result));
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.forceStopThread: {
        const threadId = ThreadId.make(String(payload.threadId ?? ""));
        const result = await forceStopPhoneLocalThread(threadId);
        this.sendSuccess(req.id, encodeForceStopResult(result));
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadProjection: {
        const threadId = ThreadId.make(String(payload.threadId ?? ""));
        const projection = await getPhoneLocalThreadProjection(threadId);
        if (!projection) {
          this.sendDefect(req.id, new Error(`Thread not found: ${threadId}`));
          return;
        }
        this.sendSuccess(req.id, encodeThreadProjection(projection));
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot: {
        const archived = await getPhoneLocalArchivedShellSnapshot();
        this.sendSuccess(req.id, encodeArchivedShellSnapshot(archived));
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadFamily: {
        const threadId = ThreadId.make(String(payload.threadId ?? ""));
        const shell = await getPhoneLocalShellSnapshot();
        const matched = shell.threads.filter((thread) => thread.id === threadId);
        this.sendSuccess(
          req.id,
          encodeThreadFamily({
            snapshotSequence: shell.snapshotSequence,
            threads: matched,
          }),
        );
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadTitles: {
        const rawIds = Array.isArray(payload.threadIds)
          ? payload.threadIds.filter((item): item is string => typeof item === "string")
          : [];
        const titles = await getPhoneLocalThreadTitles(rawIds.map((id) => ThreadId.make(id)));
        this.sendSuccess(req.id, titles);
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata: {
        const rawIds = Array.isArray(payload.threadIds)
          ? payload.threadIds.filter((item): item is string => typeof item === "string")
          : [];
        const titles = await getPhoneLocalThreadTitles(rawIds.map((id) => ThreadId.make(id)));
        const meta: Record<string, { readonly title: string; readonly projectId: string }> = {};
        for (const [id, title] of Object.entries(titles)) {
          meta[id] = { title, projectId: "phone-local:workspace" };
        }
        this.sendSuccess(req.id, meta);
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads: {
        const shell = await getPhoneLocalShellSnapshot();
        this.sendSuccess(
          req.id,
          encodeOlderSettledPage({
            snapshotSequence: shell.snapshotSequence,
            threads: [],
            counts: [],
          }),
        );
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.getTurnItem: {
        const threadId = ThreadId.make(String(payload.threadId ?? ""));
        const itemId = TurnItemId.make(String(payload.itemId ?? ""));
        const item = await getPhoneLocalTurnItem(threadId, itemId);
        this.sendSuccess(req.id, encodeGetTurnItemResult({ item }));
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.searchThreads: {
        this.sendSuccess(req.id, { matches: [] });
        return;
      }

      case WS_METHODS.projectsListEntries: {
        const dirPath = typeof payload.directoryPath === "string" ? payload.directoryPath : "";
        const entries = await listPhoneLocalWorkspaceEntries(dirPath);
        this.sendSuccess(req.id, {
          entries: entries.map((entry) => ({
            path: entry.path,
            kind: entry.kind,
          })),
          truncated: false,
        });
        return;
      }

      case WS_METHODS.projectsReadFile: {
        const relPath = typeof payload.relativePath === "string" ? payload.relativePath : "";
        const file = await readPhoneLocalWorkspaceFile(relPath);
        this.sendSuccess(req.id, {
          relativePath: file.path,
          contents: file.content,
          byteLength: new TextEncoder().encode(file.content).length,
          truncated: file.truncated,
          exists: true,
        });
        return;
      }

      case WS_METHODS.projectsWriteFile: {
        const relPath = typeof payload.relativePath === "string" ? payload.relativePath : "";
        const contents = typeof payload.contents === "string" ? payload.contents : "";
        const written = await writePhoneLocalWorkspaceFile(relPath, contents);
        this.sendSuccess(req.id, { relativePath: written.path });
        return;
      }

      case WS_METHODS.attachmentsCreateUploadUrl: {
        const input = decodeAttachmentCreateUploadUrlInput(req.payload);
        const slot = createLocalAttachmentUploadSlot({
          type: input.type === "file" ? "file" : "image",
          name: input.name,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
        });
        this.sendSuccess(req.id, encodeAttachmentCreateUploadUrlResult(slot));
        return;
      }

      case WS_METHODS.attachmentsDelete: {
        const attachmentId = typeof payload.attachmentId === "string" ? payload.attachmentId : "";
        if (attachmentId) {
          deleteLocalAttachment(attachmentId);
        }
        this.sendSuccess(req.id, undefined);
        return;
      }

      case WS_METHODS.assetsPersistChatAttachments: {
        const input = decodePersistChatAttachmentsInput(req.payload);
        const persisted = input.attachments.map((att, index) => {
          const id = att.id ?? ChatAttachmentId.make(`plimg_${Date.now().toString(36)}_${index}`);
          storeLocalAttachment({
            id,
            type: "image",
            name: att.name,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            dataUrl: att.dataUrl,
          });
          return {
            type: "image" as const,
            id,
            name: att.name,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            ...(att.source ? { source: att.source } : {}),
          };
        });
        this.sendSuccess(req.id, encodePersistChatAttachmentsResult({ attachments: persisted }));
        return;
      }

      case WS_METHODS.assetsCreateUrl: {
        const resource =
          payload.resource && typeof payload.resource === "object"
            ? (payload.resource as Record<string, unknown>)
            : null;
        const attachmentId =
          resource && typeof resource.attachmentId === "string" ? resource.attachmentId : null;
        const stored = attachmentId ? await ensureLocalAttachmentLoaded(attachmentId) : null;
        if (!stored) {
          this.sendDefect(req.id, new Error("Attachment not found on phone-local runtime."));
          return;
        }
        const safeName = encodeURIComponent(stored.name || "attachment");
        this.sendSuccess(
          req.id,
          encodeAssetCreateUrlResult({
            relativeUrl: `/api/assets/${stored.id}/${safeName}`,
            expiresAt: Date.now() + 10 * 60_000,
          }),
        );
        return;
      }

      case WS_METHODS.pullRequestsList: {
        this.sendSuccess(
          req.id,
          encodePullRequestListResult({
            viewers: {},
            providers: [],
            entries: [],
            errors: [],
            truncated: false,
            nextCursors: {},
          }),
        );
        return;
      }

      case WS_METHODS.issuesList: {
        this.sendSuccess(
          req.id,
          encodeIssueListResult({
            viewers: {},
            trackers: [],
            entries: [],
            errors: [],
            nextCursors: {},
            scopes: [],
          }),
        );
        return;
      }

      case WS_METHODS.peerLinksList:
      case WS_METHODS.peerLinksNames: {
        this.sendSuccess(req.id, { links: [] });
        return;
      }

      case WS_METHODS.workflowsCounts: {
        this.sendChunk(req.id, [encodeWorkflowCounts({ needsYou: 0, active: 0, total: 0 })]);
        this.registerStream(req.id, () => {});
        return;
      }

      // Passive streams that have no server-side items on phone-local stay open cleanly until interrupted.
      case WS_METHODS.workflowsSubscribe:
      case WS_METHODS.scheduledTasksSubscribe:
      case WS_METHODS.pullRequestsSubscribeRefreshes:
      case WS_METHODS.pullRequestsSubscribeLinkedThreadRefreshes:
      case WS_METHODS.subscribeVcsStatus:
      case WS_METHODS.subscribeVcsBranch:
      case WS_METHODS.subscribeWorktreeSetup:
      case WS_METHODS.subscribeTerminalMetadata:
      case WS_METHODS.subscribePreviewEvents:
      case WS_METHODS.subscribeDiscoveredLocalServers:
      case WS_METHODS.subscribeDeviceState:
      case WS_METHODS.subscribeProjectClones:
      case WS_METHODS.subscribeResourceTelemetry:
      case ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput:
      case ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion: {
        this.registerStream(req.id, () => {});
        return;
      }

      default: {
        this.sendDefect(req.id, new Error(`Unsupported RPC on phone-local: ${req.tag}`));
      }
    }
  }
}

export function createPhoneLocalWebSocketConstructor(
  fallback: (
    url: string,
    options?: Socket.WebSocketConstructorOptions | undefined,
  ) => Socket.WebSocketLike,
): (url: string, options?: Socket.WebSocketConstructorOptions | undefined) => Socket.WebSocketLike {
  return (url, options) => {
    if (isPhoneLocalWebSocketUrl(url)) {
      return new PhoneLocalWebSocket(url) as unknown as Socket.WebSocketLike;
    }
    return fallback(url, options);
  };
}

export const phoneLocalWebSocketLayer: Layer.Layer<Socket.WebSocketConstructor> = Layer.effect(
  Socket.WebSocketConstructor,
  Effect.map(Socket.WebSocketConstructor, createPhoneLocalWebSocketConstructor),
).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));
