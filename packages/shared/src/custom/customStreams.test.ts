import { expect, it } from "vite-plus/test";
import {
  CUSTOM_EVENT_TOPICS,
  shouldPollBuildProgress,
  buildProgressPollInterval,
  DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  HEAVY_LOAD_MAX_CONCURRENT_OPTIONS,
  EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
  parseCustomEventMessage,
  parseHeavyLoadQueueSnapshot,
  smoothBuildProgressEta,
  parseBuildProgressSnapshot,
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
} from "@t3tools/shared/custom/custom-streams";
it("validates multiplex topics and envelopes independently of heartbeat frames", () => {
  const message = {
    topic: "file-transfer",
    kind: "update",
    payload: { version: 3 },
    timestamp: 1234,
  };
  expect(parseCustomEventMessage("file-transfer", JSON.stringify(message))).toEqual(message);
  expect(parseCustomEventMessage("group-rooms", JSON.stringify(message))).toBeNull();
  expect(parseCustomEventMessage("heartbeat", "{}")).toBeNull();
  expect(parseCustomEventMessage("file-transfer", "bad")).toBeNull();
});
it("preserves historical queue IDs, queue defaults, build estimates and translation defaults", () => {
  expect(
    parseHeavyLoadQueueSnapshot({ queued: [{ ticketId: "job", threadId: "t" }, null] }),
  ).toMatchObject({
    enabled: true,
    maxConcurrent: 3,
    queued: [{ queueId: "job", ticketId: "job", position: 1 }],
  });
  expect(smoothBuildProgressEta(2000, 1000, { remainingMs: 3000, sampledAtMs: 0 })).toEqual({
    remainingMs: 2000,
    sampledAtMs: 1000,
  });
  expect(smoothBuildProgressEta(-1, 1000, null)).toBeNull();
  expect(
    parseBuildProgressSnapshot({ builds: [], serverNowMs: 100, updatedAt: "now" }),
  ).toMatchObject({ jobs: [], history: [] });
  expect(DEFAULT_THOUGHT_TRANSLATOR_CONFIG).toMatchObject({
    mode: "machine",
    translateTitles: false,
  });
});

it.each(CUSTOM_EVENT_TOPICS)("accepts an initial snapshot for %s", (topic) => {
  expect(
    parseCustomEventMessage(
      topic,
      JSON.stringify({ topic, kind: "snapshot", payload: null, timestamp: 0 }),
    ),
  ).toMatchObject({ topic, kind: "snapshot" });
});
it("polls visible connected builds and clamps host queue limits to the supported settings", () => {
  expect(
    shouldPollBuildProgress({
      appActive: true,
      focused: true,
      visible: false,
      hasConnection: true,
    }),
  ).toBe(false);
  expect(buildProgressPollInterval([])).toBe(8000);
  const job = {
    jobId: "job",
    project: "project",
    platform: "web",
    version: "1",
    stage: "building",
    percent: 10,
    status: "running" as const,
    startedAtMs: 0,
    updatedAtMs: 1,
    estimatedTotalMs: null,
    estimatedRemainingMs: null,
  };
  expect(buildProgressPollInterval([{ job, eta: null }])).toBe(2500);
  expect(parseHeavyLoadQueueSnapshot({ active: [] })).toEqual(EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT);
  expect(EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT.maxConcurrent).toBe(DEFAULT_HEAVY_LOAD_MAX_CONCURRENT);
  expect(parseHeavyLoadQueueSnapshot({ active: [], maxConcurrent: 999 })?.maxConcurrent).toBe(
    HEAVY_LOAD_MAX_CONCURRENT_OPTIONS.at(-1),
  );
});
