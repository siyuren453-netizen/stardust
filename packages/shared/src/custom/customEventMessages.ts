import {
  parseCustomEventEnvelope,
  parseCustomEventMessage,
  type CustomEventMessage,
  type CustomEventTopic,
} from "./customStreams.ts";
import { parseCustomEventJson } from "./httpPayload.ts";

export type ExtendedCustomEventTopic = CustomEventTopic | "load-queue";

export function parseExtendedCustomEventMessage(
  event: string,
  data: string,
): CustomEventMessage<CustomEventTopic> | CustomEventMessage<"load-queue"> | null {
  return event === "load-queue"
    ? parseCustomEventEnvelope(event, data)
    : parseCustomEventMessage(event, data);
}

export function customEventsPath(topics: readonly ExtendedCustomEventTopic[], encodeList: boolean) {
  const list = topics.join(",");
  return `/api/custom/events?topics=${encodeList ? encodeURIComponent(list) : list}`;
}

export function parseLegacyCustomEventMessage(
  topic: CustomEventTopic,
  event: string,
  data: string,
) {
  const allowed =
    topic === "file-transfer" ? event === "ready" || event === "change" : event === "snapshot";
  if (!allowed) return null;
  const kind: CustomEventMessage["kind"] = event === "change" ? "update" : "snapshot";
  return parseCustomEventJson(data, (payload) => ({ payload, kind }));
}

export function legacyCustomEventsPath(topic: CustomEventTopic) {
  return `/api/custom/${topic}/events`;
}
