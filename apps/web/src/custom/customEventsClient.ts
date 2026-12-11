import {
  parseLegacyCustomEventMessage,
  customEventsPath,
  legacyCustomEventsPath,
} from "@t3tools/shared/custom/custom-event-messages";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  CUSTOM_EVENT_TOPICS,
  parseCustomEventMessage,
  type CustomEventTopic,
  type CustomEventMessage,
} from "@t3tools/shared/custom/custom-streams";
import { readPrimaryEnvironmentId } from "../state/environments";
import { fetchWebCustomApi } from "./customHttpClient";
import {
  consumeSseStream,
  createSseClient,
  SseStatusError,
} from "@t3tools/shared/custom/sse-client";

interface Subscription {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly topic: CustomEventTopic;
  readonly signal: AbortSignal;
  readonly onMessage: (
    payload: unknown,
    kind: CustomEventMessage["kind"],
    multiplexed: boolean,
  ) => void;
  readonly onOpen?: () => void;
  readonly onReconnect?: () => void;
}
type Outcome = "legacy" | number;
interface Listener {
  input: Subscription;
  finish: (outcome: Outcome) => void;
}

async function openStream(path: string, environmentId: EnvironmentId | null, signal: AbortSignal) {
  return fetchWebCustomApi(path, {
    environmentId,
    signal,
    timeoutMs: 0,
    cache: "no-store",
    headers: { Accept: "text/event-stream" },
  });
}

const subscribe = createSseClient<
  EnvironmentId | null,
  EnvironmentId | null,
  CustomEventTopic,
  CustomEventMessage,
  Listener
>({
  key: (environmentId) => environmentId,
  orderTopics: (topics) => {
    const active = new Set(topics);
    return CUSTOM_EVENT_TOPICS.filter((topic) => active.has(topic));
  },
  active: () => typeof document === "undefined" || document.visibilityState !== "hidden",
  onActiveChange(listener) {
    const page = typeof document === "undefined" ? undefined : document;
    page?.addEventListener?.("visibilitychange", listener);
    return () => page?.removeEventListener?.("visibilitychange", listener);
  },
  initialRetryMs: 1_500,
  async connect(environmentId, topics, selection) {
    const status = await consumeSseStream({
      signal: selection.signal,
      open: (signal) => openStream(customEventsPath(topics, false), environmentId, signal),
      onOpen: selection.opened,
      allowLoneCarriageReturn: true,
      onFrame(event, data) {
        const message = parseCustomEventMessage(event, data);
        if (message) {
          selection.markHealthy();
          selection.deliver(message.topic, message);
        }
      },
    });
    if (status >= 400) throw new SseStatusError(status);
  },
  classifyFailure(error) {
    if (!(error instanceof SseStatusError)) return "retry";
    if (error.status === 404 || error.status === 405) return "legacy";
    if (error.status === 408 || error.status === 429 || error.status >= 500) return "retry";
    return "stop";
  },
  onOpen: ({ input }) => input.onOpen?.(),
  onMessage: ({ input }, message) => {
    if (!input.signal.aborted) input.onMessage(message.payload, message.kind, true);
  },
  onFailure: (listener, error) => {
    if (
      error instanceof SseStatusError &&
      error.status < 500 &&
      error.status !== 408 &&
      error.status !== 429
    ) {
      listener.finish(error.status);
    }
  },
  onLegacy: (listener) => listener.finish("legacy"),
  onReconnect: ({ input }) => input.onReconnect?.(),
});

export async function consumeCustomEvents(input: Subscription): Promise<number> {
  if (input.signal.aborted) return 0;
  const environmentId = input.environmentId ?? readPrimaryEnvironmentId();
  const outcome = await new Promise<Outcome>((resolve) => {
    let release: (() => void) | undefined;
    let finished = false;
    function finish(result: Outcome) {
      if (finished) return;
      finished = true;
      input.signal.removeEventListener("abort", abort);
      release?.();
      resolve(result);
    }
    function abort() {
      finish(0);
    }
    input.signal.addEventListener("abort", abort, { once: true });
    release = subscribe(environmentId, input.topic, { input, finish });
    if (finished) release();
  });
  if (outcome !== "legacy") return outcome;

  return consumeSseStream({
    signal: input.signal,
    open: (signal) => openStream(legacyCustomEventsPath(input.topic), environmentId, signal),
    allowLoneCarriageReturn: true,
    ...(input.onOpen ? { onOpen: input.onOpen } : {}),
    onFrame(event, data) {
      const message = parseLegacyCustomEventMessage(input.topic, event, data);
      if (message) input.onMessage(message.payload, message.kind, false);
    },
  });
}
