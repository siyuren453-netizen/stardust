import {
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { buildThreadFeed, deriveThreadFeedPresentation } from "../../../lib/threadActivity";
import { createInitialInteractionState, toggleRunFold } from "./runFoldDisclosure";
import type { ThreadFeedInteractionState } from "./types";

const threadId = ThreadId.make("thread-fold");
const runId = RunId.make("run-live");
const startedAt = "2026-12-11T10:00:00.000Z";

function base(id: string, second: number) {
  const timestamp = DateTime.makeUnsafe(`2026-12-11T10:00:0${second}.000Z`);
  return {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: second,
    status: "completed" as const,
    title: null,
    startedAt: timestamp,
    completedAt: timestamp,
    updatedAt: timestamp,
  };
}

const items: OrchestrationV2TurnItem[] = [
  {
    ...base("prompt", 0),
    type: "user_message",
    messageId: MessageId.make("prompt"),
    createdBy: "user",
    creationSource: "mobile",
    inputIntent: "turn_start",
    text: "Fix the board",
    attachments: [],
  },
  {
    ...base("thought-1", 1),
    type: "reasoning",
    text: "Reading the board screen.",
    streaming: false,
  },
  {
    ...base("command-1", 2),
    type: "command_execution",
    input: "rg board",
    output: "",
    exitCode: 0,
  },
  {
    ...base("thought-2", 3),
    type: "reasoning",
    text: "Checking the tab bar next.",
    streaming: false,
  },
  {
    ...base("command-2", 4),
    type: "command_execution",
    status: "running",
    completedAt: null,
    input: "sed -n 1,40p tabs.ts",
  },
];

const feed = buildThreadFeed(
  items.map((item, position): OrchestrationV2ProjectedTurnItem => ({
    position,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  })),
);

function present(state: ThreadFeedInteractionState, expandProcessByDefault = false) {
  return deriveThreadFeedPresentation(
    feed,
    { runId, status: "running", startedAt, completedAt: null },
    state.expandedTurnIds,
    new Set(),
    startedAt,
    false,
    undefined,
    {
      toolCallVisibility: "showAll",
      revealedMessageId: null,
      expandProcessByDefault,
      collapsedRunIds: state.collapsedRunIds,
    },
  );
}

const processRows = (rows: ReturnType<typeof present>) =>
  rows.filter((row) => row.type === "activity-group");

describe("live run fold on mobile", () => {
  it("keeps a running turn's thoughts and commands in one row showing the latest step", () => {
    const rows = present(createInitialInteractionState());

    expect(processRows(rows)).toEqual([]);
    expect(rows.map((row) => row.type)).toEqual(["message", "run-fold"]);
    const fold = rows.at(-1);
    expect(fold?.type === "run-fold" && fold.expanded).toBe(false);
    expect(fold?.type === "run-fold" && fold.preview).toBe("Checking the tab bar next.");
  });

  it("opens on the first tap and folds back on the second", () => {
    const opened = toggleRunFold(createInitialInteractionState(), runId, false);
    expect(processRows(present(opened)).length).toBeGreaterThan(0);

    const closed = toggleRunFold(opened, runId, false);
    expect(processRows(present(closed))).toEqual([]);
  });

  it("starts open when the person chose to expand the process by default", () => {
    const initial = createInitialInteractionState();
    expect(present(initial, true)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "run-fold", expanded: true }),
        expect.objectContaining({ type: "work-toggle", expanded: false, hiddenCount: 4 }),
      ]),
    );
    expect(processRows(present(initial, true))).toEqual([]);

    const closed = toggleRunFold(initial, runId, true);
    expect(processRows(present(closed, true))).toEqual([]);
  });
});
