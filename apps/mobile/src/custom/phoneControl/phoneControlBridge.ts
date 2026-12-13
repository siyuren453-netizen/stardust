import {
  CommandId,
  MessageId,
  PHONE_LOCAL_ENV_ID,
  PhoneControlCommandRequest,
  type EnvironmentId,
  type ModelSelection,
  type PhoneControlCommandResponse,
  type PhoneControlPlatform,
} from "@t3tools/contracts";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";
import { Platform } from "react-native";

import { m } from "../../i18n/messages";
import { subscribeAppActive, subscribeAppState } from "../../lib/appState";
import * as NativePhoneControl from "../../native/phoneControl";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { consumeMobileEventStream, isCustomEventsAuthError } from "../customEventsClient";
import {
  fetchCustomApi,
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "../customHttp";
import {
  FALLBACK_INSTANCE_ID,
  FALLBACK_MODEL_SLUG,
  PHONE_LOCAL_PROJECT_ID,
  buildPhoneLocalServerConfig,
  deriveTitleFromPrompt,
} from "../phoneLocal/phoneLocalProjection";
import {
  ensurePhoneLocalInitialized,
  launchPhoneLocalThread,
} from "../phoneLocal/phoneLocalRuntime";
import { handlePhoneControlDeepLink } from "./phoneControlCallbacks";
import { executePhoneControlCommand } from "./phoneControlExecutor";
import {
  getOrCreatePhoneControlDeviceId,
  getPhoneControlSettings,
  hydratePhoneControlSettings,
  subscribePhoneControlSettings,
  updatePhoneControlSettings,
} from "./phoneControlSettings";

export interface PhoneControlBridgeStatus {
  readonly activeHostCount: number;
  readonly connectedEnvironmentIds: ReadonlyArray<string>;
}

const DEFAULT_REMOTE_COMMAND_TIMEOUT_MS = 45_000;
const decodeCommandRequest = Schema.decodeUnknownOption(PhoneControlCommandRequest);

let currentStatus: PhoneControlBridgeStatus = Object.freeze({
  activeHostCount: 0,
  connectedEnvironmentIds: Object.freeze([]),
});
const statusListeners = new Set<() => void>();

function updateBridgeStatus(environmentIds: ReadonlyArray<string>): void {
  const sorted = [...environmentIds].sort();
  if (
    sorted.length === currentStatus.connectedEnvironmentIds.length &&
    sorted.every((id, index) => id === currentStatus.connectedEnvironmentIds[index])
  ) {
    return;
  }
  currentStatus = Object.freeze({
    activeHostCount: sorted.length,
    connectedEnvironmentIds: Object.freeze(sorted),
  });
  for (const listener of statusListeners) {
    listener();
  }
}

export function getPhoneControlBridgeStatus(): PhoneControlBridgeStatus {
  return currentStatus;
}

export function subscribePhoneControlBridgeStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function currentPlatform(): PhoneControlPlatform {
  return Platform.OS === "ios" ? "ios" : "android";
}

function buildStreamPathname(input: {
  readonly deviceId: string;
  readonly label: string;
  readonly platform: PhoneControlPlatform;
  readonly controlMode: string;
  readonly guardMode: string;
  readonly capabilities: ReadonlyArray<string>;
  readonly osVersion?: string | undefined;
  readonly appVersion?: string | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("deviceId", input.deviceId.slice(0, 128));
  params.set("label", input.label.slice(0, 128));
  params.set("platform", input.platform);
  params.set("controlMode", input.controlMode);
  params.set("guardMode", input.guardMode);
  params.set("capabilities", input.capabilities.join(",").slice(0, 512));
  if (input.osVersion) params.set("osVersion", input.osVersion.slice(0, 64));
  if (input.appVersion) params.set("appVersion", input.appVersion.slice(0, 64));
  return `/api/custom/phone-control/stream?${params.toString()}`;
}

export function parseCancelRequestId(event: string, data: string): string | null {
  if (event !== "cancel") return null;
  const trimmed = data.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object") {
      if (
        "requestId" in parsed &&
        typeof parsed.requestId === "string" &&
        parsed.requestId.trim()
      ) {
        return parsed.requestId.trim();
      }
      if ("id" in parsed && typeof parsed.id === "string" && parsed.id.trim()) {
        return parsed.id.trim();
      }
    }
    if (typeof parsed === "string" && parsed.trim()) {
      return parsed.trim();
    }
    return null;
  } catch {
    return trimmed;
  }
}

function parseIncomingCommand(event: string, data: string): PhoneControlCommandRequest | null {
  if (!data || data.trim().length === 0) return null;
  if (
    event === "ping" ||
    event === "heartbeat" ||
    event === "ready" ||
    event === "connected" ||
    event === "cancel"
  ) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  const direct = decodeCommandRequest(parsed);
  if (Option.isSome(direct)) {
    return direct.value;
  }
  if (parsed && typeof parsed === "object" && "command" in parsed) {
    const nested = decodeCommandRequest((parsed as { readonly command: unknown }).command);
    if (Option.isSome(nested)) {
      return nested.value;
    }
  }
  return null;
}

export function waitForRetryDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal.removeEventListener("abort", cleanup);
      resolve();
    };
    timer = setTimeout(cleanup, delayMs);
    signal.addEventListener("abort", cleanup, { once: true });
  });
}

interface HostBridgeRunner {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly stop: () => void;
}

function startHostBridge(
  environmentId: EnvironmentId,
  connection: CustomServerConnection,
  onConnectedChange: (envId: EnvironmentId, connected: boolean) => void,
): HostBridgeRunner {
  const controller = new AbortController();
  const signal = controller.signal;
  const inFlightRequests = new Map<string, AbortController>();
  const key = JSON.stringify([
    environmentId,
    connection.httpBaseUrl,
    connection.authorizationHeader ?? connection.bearerToken ?? connection.dpop?.accessToken ?? "",
  ]);

  const abortAllInFlight = () => {
    for (const reqController of inFlightRequests.values()) {
      reqController.abort();
    }
    inFlightRequests.clear();
  };

  const sendResponse = async (response: PhoneControlCommandResponse) => {
    try {
      await fetchCustomApi({
        connection,
        pathname: "/api/custom/phone-control/respond",
        method: "POST",
        includeJsonContentType: true,
        body: JSON.stringify(response),
        timeoutMs: 15_000,
      });
    } catch {
      // Host may have disconnected while the command ran.
    }
  };

  const handleCommand = (command: PhoneControlCommandRequest) => {
    const existing = inFlightRequests.get(command.requestId);
    if (existing) {
      existing.abort();
      inFlightRequests.delete(command.requestId);
    }
    const reqController = new AbortController();
    inFlightRequests.set(command.requestId, reqController);
    // Never grant a new full timeout to a command that waited on the host.
    // The executor checks this absolute deadline before/after approval and dispatch.
    const localDeadline = Date.now() + (command.timeoutMs ?? DEFAULT_REMOTE_COMMAND_TIMEOUT_MS);
    const deadlineMs =
      command.deadlineAtMs === undefined
        ? localDeadline
        : Number.isFinite(command.deadlineAtMs)
          ? Math.min(command.deadlineAtMs, localDeadline)
          : 0;

    const callerLabel = command.callerLabel?.trim() || m(msg("Desktop Agent"));
    const remoteTaskId = command.taskId?.trim()
      ? `remote:${String(environmentId)}:${command.taskId.trim()}`
      : `remote:${String(environmentId)}:req:${command.requestId}`;
    void executePhoneControlCommand({
      requestId: command.requestId,
      source: "remote",
      taskId: remoteTaskId,
      payload: command.payload,
      callerLabel,
      reason: command.reason,
      timeoutMs: command.timeoutMs,
      deadlineMs,
      signal: reqController.signal,
    }).then((response) => {
      if (inFlightRequests.get(command.requestId) === reqController) {
        inFlightRequests.delete(command.requestId);
      }
      return sendResponse(response);
    });
  };

  let retryDelayMs = 1_500;
  let useLegacyControlMode = false;

  const loop = async () => {
    while (!signal.aborted) {
      const settings = getPhoneControlSettings();
      if (!settings.remoteControlEnabled || settings.emergencyStopped) {
        abortAllInFlight();
        onConnectedChange(environmentId, false);
        return;
      }

      let attemptedControlMode = "unavailable";
      try {
        const [deviceId, diagnostics] = await Promise.all([
          getOrCreatePhoneControlDeviceId(),
          NativePhoneControl.getNativePhoneControlDiagnostics({
            iosWdaUrl: settings.iosWdaUrl,
            iosTunnelAddress: settings.iosTunnelAddress,
            guardMode: settings.guardMode,
            emergencyStopped: settings.emergencyStopped,
          }).catch(() => null),
        ]);
        if (signal.aborted) return;

        const rawControlMode = diagnostics?.controlMode ?? "unavailable";
        attemptedControlMode =
          useLegacyControlMode &&
          (rawControlMode === "ios_coredevice" || rawControlMode === "ios_native_tools")
            ? diagnostics?.iosWdaReachable
              ? "ios_wda"
              : "ios_shortcuts_only"
            : rawControlMode;

        const pathname = buildStreamPathname({
          deviceId,
          label: settings.deviceLabel,
          platform: diagnostics?.platform ?? currentPlatform(),
          controlMode: attemptedControlMode,
          guardMode: settings.guardMode,
          capabilities: diagnostics?.capabilities ?? ["diagnostics"],
          osVersion: String(Platform.Version ?? ""),
          appVersion: Constants.expoConfig?.version,
        });

        await consumeMobileEventStream({
          connection,
          pathname,
          signal,
          onFrame: (event, data) => {
            retryDelayMs = 1_500;
            onConnectedChange(environmentId, true);
            const cancelledId = parseCancelRequestId(event, data);
            if (cancelledId !== null) {
              const target = inFlightRequests.get(cancelledId);
              if (target) {
                target.abort();
                inFlightRequests.delete(cancelledId);
              }
              return;
            }
            const command = parseIncomingCommand(event, data);
            if (command) {
              handleCommand(command);
            }
          },
        });
        // Stream ended (disconnect): revoke any pending approvals from this disconnected session.
        abortAllInFlight();
      } catch (error) {
        abortAllInFlight();
        onConnectedChange(environmentId, false);
        if (signal.aborted) return;
        if (isCustomEventsAuthError(error)) {
          return;
        }
        const status =
          error &&
          typeof error === "object" &&
          "status" in error &&
          typeof error.status === "number"
            ? error.status
            : null;
        if (
          status === 400 &&
          !useLegacyControlMode &&
          (attemptedControlMode === "ios_coredevice" || attemptedControlMode === "ios_native_tools")
        ) {
          useLegacyControlMode = true;
          retryDelayMs = 1_500;
          continue;
        }
        // Stop retrying frequently if the desktop server does not expose phone-control routes yet.
        if (status === 404 || status === 405 || status === 501) {
          retryDelayMs = Math.min(60_000, Math.max(retryDelayMs * 2, 15_000));
        }
      }

      if (signal.aborted) return;
      onConnectedChange(environmentId, false);
      await waitForRetryDelay(retryDelayMs, signal);
      retryDelayMs = Math.min(30_000, retryDelayMs * 2);
    }
  };

  void loop();

  return {
    key,
    environmentId,
    stop: () => {
      controller.abort();
      abortAllInFlight();
      onConnectedChange(environmentId, false);
    },
  };
}

async function readPendingIosAssistantPrompt(): Promise<string | null> {
  if (Platform.OS !== "ios") return null;
  const candidate = (
    NativePhoneControl as {
      readonly consumePendingIosAssistantPrompt?: () => Promise<string | null>;
    }
  ).consumePendingIosAssistantPrompt;
  if (typeof candidate !== "function") return null;
  try {
    const prompt = await candidate();
    return typeof prompt === "string" && prompt.trim().length > 0 ? prompt.trim() : null;
  } catch {
    return null;
  }
}

function pickDefaultPhoneLocalModelSelection(): ModelSelection {
  const config = buildPhoneLocalServerConfig();
  for (const provider of config.providers) {
    const firstModel = provider.models[0];
    if (firstModel) {
      return {
        instanceId: provider.instanceId,
        model: firstModel.slug,
      };
    }
  }
  return {
    instanceId: FALLBACK_INSTANCE_ID,
    model: FALLBACK_MODEL_SLUG,
  };
}

export function installIosAssistantPromptConsumer(openPath: (href: string) => void): () => void {
  let disposed = false;
  let consuming = false;

  const consumeOnce = async () => {
    if (disposed || consuming) return;
    consuming = true;
    try {
      const prompt = await readPendingIosAssistantPrompt();
      if (disposed || !prompt) return;

      await hydratePhoneControlSettings();
      if (!getPhoneControlSettings().localRuntimeEnabled) {
        updatePhoneControlSettings({ localRuntimeEnabled: true });
      }
      await ensurePhoneLocalInitialized();
      if (disposed) return;

      const modelSelection = pickDefaultPhoneLocalModelSelection();
      const launched = await launchPhoneLocalThread({
        commandId: CommandId.make(`ios_intent_${Date.now().toString(36)}`),
        creationSource: "mobile",
        projectId: PHONE_LOCAL_PROJECT_ID,
        title: deriveTitleFromPrompt(prompt, m(msg("Phone Local Chat"))),
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId: MessageId.make(`ios_intent_msg_${Date.now().toString(36)}`),
          text: prompt,
          attachments: [],
        },
      });
      if (!disposed) {
        openPath(`/threads/${PHONE_LOCAL_ENV_ID}/${launched.threadId}`);
      }
    } catch {
      // Ignore transient launch failures during app startup.
    } finally {
      consuming = false;
    }
  };

  void consumeOnce();
  const unsubAppActive = subscribeAppActive(() => {
    void consumeOnce();
  });

  return () => {
    disposed = true;
    unsubAppActive();
  };
}

export function installPhoneControlBridge(): () => void {
  let disposed = false;
  const runners = new Map<EnvironmentId, HostBridgeRunner>();
  const connectedHosts = new Set<EnvironmentId>();
  const preparedSubscriptions = new Map<EnvironmentId, () => void>();

  const syncStatus = () => {
    updateBridgeStatus([...connectedHosts]);
  };

  const handleHostConnectedChange = (envId: EnvironmentId, connected: boolean) => {
    if (connected) {
      connectedHosts.add(envId);
    } else {
      connectedHosts.delete(envId);
    }
    syncStatus();
  };

  const stopAllRunners = () => {
    for (const runner of runners.values()) {
      runner.stop();
    }
    runners.clear();
    connectedHosts.clear();
    syncStatus();
  };

  const reconcile = () => {
    if (disposed) return;
    const settings = getPhoneControlSettings();
    const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);

    // Keep prepared-connection subscriptions aligned with non-local environments.
    const remoteIds = new Set<EnvironmentId>();
    for (const [envId] of presentations.entries()) {
      if (envId === PHONE_LOCAL_ENV_ID) continue;
      remoteIds.add(envId);
      if (!preparedSubscriptions.has(envId)) {
        const unsub = appAtomRegistry.subscribe(
          environmentSession.preparedConnectionValueAtom(envId),
          reconcile,
        );
        preparedSubscriptions.set(envId, unsub);
      }
    }
    for (const [envId, unsub] of preparedSubscriptions.entries()) {
      if (!remoteIds.has(envId)) {
        unsub();
        preparedSubscriptions.delete(envId);
      }
    }

    if (!settings.remoteControlEnabled || settings.emergencyStopped) {
      stopAllRunners();
      return;
    }

    const desired = new Map<EnvironmentId, CustomServerConnection>();
    for (const [envId, presentation] of presentations.entries()) {
      if (envId === PHONE_LOCAL_ENV_ID) continue;
      if (presentation.connection.phase !== "connected") continue;
      const prepared = Option.getOrNull(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(envId)),
      );
      const connection = resolveCustomServerConnectionFromPrepared(prepared);
      if (connection) {
        desired.set(envId, connection);
      }
    }

    for (const [envId, runner] of runners.entries()) {
      if (!desired.has(envId)) {
        runner.stop();
        runners.delete(envId);
      }
    }

    for (const [envId, connection] of desired.entries()) {
      const nextKey = JSON.stringify([
        envId,
        connection.httpBaseUrl,
        connection.authorizationHeader ??
          connection.bearerToken ??
          connection.dpop?.accessToken ??
          "",
      ]);
      const existing = runners.get(envId);
      if (existing && existing.key === nextKey) {
        continue;
      }
      existing?.stop();
      runners.set(envId, startHostBridge(envId, connection, handleHostConnectedChange));
    }
  };

  const unsubSettings = subscribePhoneControlSettings(() => {
    // Reconnect streams when guardMode / deviceLabel / toggle / emergencyStop changes.
    stopAllRunners();
    reconcile();
  });
  const unsubPresentations = appAtomRegistry.subscribe(
    environmentPresentations.presentationsAtom,
    reconcile,
    { immediate: true },
  );
  const unsubAppState = subscribeAppState(() => {
    reconcile();
  });
  const linkingSubscription = Linking.addEventListener("url", ({ url }) => {
    handlePhoneControlDeepLink(url);
  });
  void Linking.getInitialURL()
    .then((initialUrl) => {
      if (initialUrl) handlePhoneControlDeepLink(initialUrl);
    })
    .catch(() => undefined);

  void hydratePhoneControlSettings().then(() => {
    if (!disposed) reconcile();
  });

  return () => {
    disposed = true;
    linkingSubscription.remove();
    unsubAppState();
    unsubPresentations();
    unsubSettings();
    for (const unsub of preparedSubscriptions.values()) {
      unsub();
    }
    preparedSubscriptions.clear();
    stopAllRunners();
  };
}
