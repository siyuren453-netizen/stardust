import { expect, it } from "vite-plus/test";
import {
  sanitizeSyncQuickPrompts,
  PERSONAL_SYNC_MAX_QUICK_PROMPTS,
  parsePersonalSyncPayload,
  parsePersonalSyncConflict,
  mergeAssistantReadWatermarks,
  rebasePersonalSyncPatch,
} from "@t3tools/shared/custom/personal-sync";
import { EnvironmentId } from "@t3tools/contracts";
const prompt = (id: string, content = id) => ({ id, title: id, content, tag: "" });
it("normalizes unique prompts under the server limit and keeps public translator settings", () => {
  const items = Array.from({ length: 201 }, (_, i) => prompt(String(i)));
  const snapshot = parsePersonalSyncPayload({
    ok: true,
    quickPrompts: [null, prompt(""), items[0], ...items],
    thoughtTranslator: { translateTitles: false, hasApiKey: true, apiKey: "redacted", mode: "llm" },
  });
  expect(snapshot?.quickPrompts).toEqual(items.slice(0, PERSONAL_SYNC_MAX_QUICK_PROMPTS));
  expect(snapshot?.thoughtTranslator).toEqual({
    translateTitles: false,
    mode: "llm",
    hasApiKey: true,
  });
});
it("refuses a combined list over the limit rather than silently deleting additions", () => {
  const base = parsePersonalSyncPayload({ ok: true, version: 1, quickPrompts: [] })!;
  const quickPrompts = Array.from({ length: PERSONAL_SYNC_MAX_QUICK_PROMPTS }, (_, i) =>
    prompt(String(i)),
  );
  expect(() =>
    rebasePersonalSyncPatch(
      base,
      { quickPrompts },
      {
        ...base,
        version: 2,
        quickPrompts: [prompt("remote")],
      },
    ),
  ).toThrow(RangeError);
});
it("rebases independent additions, edits, deletions and read cursors on a conflict", () => {
  const base = parsePersonalSyncPayload({
    ok: true,
    version: 1,
    quickPrompts: [prompt("gone"), prompt("edited")],
  })!;
  const remote = parsePersonalSyncConflict({
    errorCode: "version_conflict",
    snapshot: {
      version: 2,
      quickPrompts: [prompt("gone"), prompt("edited", "remote"), prompt("new")],
      assistantReadWatermarks: { a: 30 },
    },
  })!;
  expect(
    rebasePersonalSyncPatch(
      base,
      {
        quickPrompts: [prompt("edited"), prompt("local")],
        assistantReadWatermarks: { a: 29, b: 40 },
      },
      remote,
    ),
  ).toEqual({
    expectedVersion: 2,
    quickPrompts: [prompt("edited", "remote"), prompt("local"), prompt("new")],
    assistantReadWatermarks: { b: 40 },
  });
  const visits = mergeAssistantReadWatermarks(
    { "env:a": "1970-01-01T00:00:00.100Z", "other:c": "1970-01-01T00:00:00.200Z" },
    { a: 90, b: 120 },
    EnvironmentId.make("env"),
  );
  expect(visits.missingOrNewerForRemote).toEqual({ "env:a": 100 });
  expect(visits.mergedVisits["env:b"]).toBe("1970-01-01T00:00:00.120Z");
});

it("replaces invalid IDs, truncates long tags, and drops oversized prompt bodies", () => {
  expect(
    sanitizeSyncQuickPrompts([
      { ...prompt("id"), id: "x".repeat(129), tag: "t".repeat(65) },
      prompt("large", "x".repeat(8001)),
    ]),
  ).toEqual([{ id: "custom-prompt-1", title: "id", tag: "t".repeat(64), content: "id" }]);
});
