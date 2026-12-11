import {
  customEventsPath,
  parseExtendedCustomEventMessage as parseMobileCustomEventMessage,
  type ExtendedCustomEventTopic as MobileCustomEventTopic,
} from "@t3tools/shared/custom/custom-event-messages";
import { consumeSseStream, SseStatusError } from "@t3tools/shared/custom/sse-client";
import {
  createPollingSseClient,
  type PollingSseConnection,
} from "@t3tools/shared/custom/polling-sse-client";
import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

export { parseMobileCustomEventMessage, type MobileCustomEventTopic };
export { createIncrementalSseFrameParser } from "@t3tools/shared/custom/sse-client";
export {
  isCustomEventsAuthError,
  type CustomEventsUnauthorizedError,
} from "@t3tools/shared/custom/polling-sse-client";

type StreamConnection = PollingSseConnection<CustomServerConnection, MobileCustomEventTopic>;

const openStream: StreamConnection = async (connection, topics, signal, deliver) => {
  await consumeMobileEventStream({
    connection,
    pathname: customEventsPath(topics, true),
    signal,
    onFrame(event, data) {
      const message = parseMobileCustomEventMessage(event, data);
      if (message) deliver(message.topic, message.payload);
    },
  });
};

export async function consumeMobileEventStream({
  connection,
  pathname,
  signal,
  fetchImpl,
  onFrame,
}: {
  connection: CustomServerConnection;
  pathname: string;
  signal: AbortSignal;
  fetchImpl?: typeof globalThis.fetch | undefined;
  onFrame: (event: string, data: string) => void;
}): Promise<void> {
  const status = await consumeSseStream({
    signal,
    onFrame,
    requireEventStream: true,
    async open(signal) {
      const send = fetchImpl ?? (await import("expo/fetch").catch(() => null))?.fetch;
      if (!send) throw new SseStatusError(415, "Streaming unavailable");
      return fetchCustomApi({
        connection,
        pathname,
        method: "GET",
        headers: { Accept: "text/event-stream" },
        fetchImpl: send as typeof globalThis.fetch,
        timeoutMs: 0,
        signal,
      });
    },
  });
  if (status >= 400 && !signal.aborted) throw new SseStatusError(status);
}

export function createCustomEventsClient(deps: {
  open: StreamConnection | null;
  active: () => boolean;
  onActiveChange: (listener: () => void) => () => void;
}) {
  return createPollingSseClient({
    ...deps,
    key: (connection: CustomServerConnection) =>
      JSON.stringify([
        connection.httpBaseUrl,
        connection.dpop?.environmentId,
        connection.authorizationHeader ?? connection.bearerToken ?? connection.dpop?.accessToken,
        connection.headers,
      ]),
  });
}
export type SubscribeCustomEvents = ReturnType<typeof createCustomEventsClient>;

// Load the native lifecycle on first subscription. Pure HTTP consumers also run outside React Native.
let nativeClient: Promise<SubscribeCustomEvents> | undefined;
export const subscribeCustomEvents: SubscribeCustomEvents = (connection, topic, listener) => {
  nativeClient ??= import("../lib/appState").then(({ isAppActive, subscribeAppState }) =>
    createCustomEventsClient({
      open: openStream,
      active: isAppActive,
      onActiveChange: subscribeAppState,
    }),
  );
  let cancelled = false;
  let release: (() => void) | undefined;
  void nativeClient
    .then((subscribe) => {
      if (!cancelled) release = subscribe(connection, topic, listener);
    })
    .catch((error) => listener.onError?.(error));
  return () => {
    cancelled = true;
    release?.();
  };
};
