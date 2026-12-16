import { MessageId, RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import type { ThreadFeedEntry } from "../../../lib/threadActivity";
import { deriveReplyDetails } from "./replyDetails";

vi.mock("react-native", () => ({}));
vi.mock("expo-clipboard", () => ({}));
vi.mock("../../../components/ui/AppSymbol", () => ({}));
vi.mock("../../../components/ui/AppText", () => ({}));
vi.mock("../../../components/ui/Button", () => ({}));

function prompt(id: string, text: string) {
  const createdAt = "2026-12-16T10:00:00Z";
  return {
    id,
    type: "message",
    createdAt,
    message: {
      id: MessageId.make(id),
      role: "user",
      text,
      attachments: [],
      runId: null,
      streaming: false,
      visibility: "local",
      sourceThreadId: ThreadId.make("thread"),
      createdAt,
      updatedAt: createdAt,
    },
  } satisfies ThreadFeedEntry;
}

it("retries the prompt for the chosen reply and excludes queue time from its duration", () => {
  const first = prompt("first", "Read the file");
  const last = prompt("last", "Summarize it");
  const run = {
    id: RunId.make("run-1"),
    ordinal: 1,
    status: "completed" as const,
    userMessageId: first.message.id,
    startedAt: DateTime.makeUnsafe("2026-12-16T10:00:00Z"),
    workStartedAt: DateTime.makeUnsafe("2026-12-16T10:02:00Z"),
    completedAt: DateTime.makeUnsafe("2026-12-16T11:44:00Z"),
  };
  const missing = { ...run, id: RunId.make("missing"), userMessageId: MessageId.make("unloaded") };
  const { retrySources, runDurationMsByRunId } = deriveReplyDetails(
    [first, last],
    [run, { ...run, ordinal: 2, id: RunId.make("run-2"), userMessageId: last.message.id }, missing],
  );
  expect(retrySources.get(run.id)).toBe(first.message);
  expect(retrySources.has(missing.id)).toBe(false);
  expect(runDurationMsByRunId.get(run.id)).toBe(102 * 60_000);
});
