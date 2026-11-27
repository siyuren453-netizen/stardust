import type { HandoffTimelineRun } from "@t3tools/client-runtime/handoff";
import { ProviderInstanceId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  formatCompactModelName,
  formatProviderLabel,
  formatTurnDuration,
  makeMinimalModelSelection,
  resolveCrossModelTurnSummary,
  type CrossModelAttempt,
  type CrossModelFullRun,
} from "./CrossModelTurnFooter.logic";

function makeRun(input: {
  id: string;
  ordinal: number;
  provider: string;
  model: string;
}): HandoffTimelineRun {
  const providerInstanceId = ProviderInstanceId.make(input.provider);
  return {
    id: RunId.make(input.id),
    ordinal: input.ordinal,
    providerInstanceId,
    modelSelection: makeMinimalModelSelection(providerInstanceId, input.model),
  };
}

describe("CrossModelTurnFooter.logic", () => {
  it("shortens common model slugs cleanly", () => {
    expect(formatCompactModelName("claude-sonnet-4-6")).toBe("Sonnet 4.6");
    expect(formatCompactModelName("anthropic/claude-opus-4-6-20260201")).toBe("Opus 4.6");
    expect(formatCompactModelName("gpt-5.3-codex")).toBe("GPT-5.3 Codex");
    expect(formatCompactModelName("openai/gpt-4o-mini-2025-07-18")).toBe("GPT-4o Mini");
    expect(formatCompactModelName("gemini-2.5-pro")).toBe("Gemini 2.5 Pro");
    expect(formatCompactModelName("o3-mini")).toBe("o3-mini");
    expect(formatCompactModelName("   ")).toBe("unknown");
  });

  it("maps built-in provider ids to friendly labels", () => {
    expect(formatProviderLabel("claudeAgent")).toBe("Claude");
    expect(formatProviderLabel("codex")).toBe("Codex");
    expect(formatProviderLabel("antigravity")).toBe("Antigravity");
    expect(formatProviderLabel("custom-proxy")).toBe("custom-proxy");
  });

  it("shows compact model name when no model switch happened", () => {
    const runs = [
      makeRun({ id: "run-1", ordinal: 1, provider: "claudeAgent", model: "claude-sonnet-4-6" }),
      makeRun({ id: "run-2", ordinal: 2, provider: "claudeAgent", model: "claude-sonnet-4-6" }),
    ];

    const summary = resolveCrossModelTurnSummary({
      runId: "run-2",
      runs,
      fallbackStartedAt: "2026-11-27T10:00:00.000Z",
      fallbackCompletedAt: "2026-11-27T10:00:04.200Z",
    });

    expect(summary).not.toBeNull();
    expect(summary!.switched).toBe(false);
    expect(summary!.switchScope).toBe("none");
    expect(summary!.inlineLabel).toBe("Sonnet 4.6");
    expect(summary!.durationMs).toBe(4200);
    expect(summary!.attemptCount).toBe(1);
    expect(summary!.fallbackCount).toBe(0);
  });

  it("detects cross-turn model switch and displays previous -> current trajectory", () => {
    const runs = [
      makeRun({ id: "run-1", ordinal: 1, provider: "claudeAgent", model: "claude-sonnet-4-6" }),
      makeRun({ id: "run-2", ordinal: 2, provider: "codex", model: "gpt-5.3-codex" }),
    ];

    const summary = resolveCrossModelTurnSummary({ runId: "run-2", runs });
    expect(summary).not.toBeNull();
    expect(summary!.switched).toBe(true);
    expect(summary!.switchScope).toBe("cross-turn");
    expect(summary!.inlineLabel).toBe("Sonnet 4.6 → GPT-5.3 Codex");
    expect(summary!.previous?.providerLabel).toBe("Claude");
    expect(summary!.current.providerLabel).toBe("Codex");
  });

  it("disambiguates cross-provider switch when model slug stays identical", () => {
    const runs = [
      makeRun({ id: "run-1", ordinal: 1, provider: "codex-personal", model: "gpt-5.4" }),
      makeRun({ id: "run-2", ordinal: 2, provider: "codex-work", model: "gpt-5.4" }),
    ];

    const summary = resolveCrossModelTurnSummary({ runId: "run-2", runs });
    expect(summary).not.toBeNull();
    expect(summary!.switched).toBe(true);
    expect(summary!.inlineLabel).toBe("codex-personal/GPT-5.4 → codex-work/GPT-5.4");
  });

  it("detects same-turn usage-limit fallback chain, attempts, and Effect DateTime duration", () => {
    const run1 = makeRun({
      id: "run-1",
      ordinal: 1,
      provider: "codex",
      model: "gpt-5.3-codex",
    });
    const run2 = makeRun({
      id: "run-2",
      ordinal: 2,
      provider: "claudeAgent",
      model: "claude-opus-4-6",
    });

    const fullRuns: CrossModelFullRun[] = [
      {
        ...run1,
        status: "failed",
      },
      {
        ...run2,
        status: "completed",
        usageLimitContinuationOfRunId: run1.id,
        startedAt: DateTime.makeUnsafe("2026-11-27T10:00:00.000Z"),
        completedAt: DateTime.makeUnsafe("2026-11-27T10:01:15.000Z"),
      },
    ];
    const attempts: CrossModelAttempt[] = [
      {
        runId: run1.id,
        attemptOrdinal: 1,
        providerInstanceId: run1.providerInstanceId,
        reason: "initial",
        status: "failed",
      },
      {
        runId: run2.id,
        attemptOrdinal: 1,
        providerInstanceId: run2.providerInstanceId,
        reason: "initial",
        status: "failed",
      },
      {
        runId: run2.id,
        attemptOrdinal: 2,
        providerInstanceId: run2.providerInstanceId,
        reason: "retry",
        status: "completed",
      },
    ];

    const summary = resolveCrossModelTurnSummary({
      runId: "run-2",
      runs: [run1, run2],
      fullRuns,
      attempts,
    });

    expect(summary).not.toBeNull();
    expect(summary!.switched).toBe(true);
    expect(summary!.switchScope).toBe("same-turn");
    expect(summary!.switchReason).toBe("usage_limit");
    expect(summary!.inlineLabel).toBe("GPT-5.3 Codex → Opus 4.6");
    expect(summary!.attemptCount).toBe(3);
    expect(summary!.fallbackCount).toBe(2);
    expect(summary!.durationMs).toBe(75_000);
    expect(summary!.status).toBe("completed");
  });

  it("ignores rolled_back runs and omits unstable duration while streaming", () => {
    const run1 = makeRun({
      id: "run-1",
      ordinal: 1,
      provider: "claudeAgent",
      model: "claude-opus-4-6",
    });
    const run2 = makeRun({ id: "run-2", ordinal: 2, provider: "codex", model: "gpt-5.3-codex" });
    const run3 = makeRun({
      id: "run-3",
      ordinal: 3,
      provider: "claudeAgent",
      model: "claude-opus-4-6",
    });

    const summary = resolveCrossModelTurnSummary({
      runId: "run-3",
      runs: [run1, run2, run3],
      fullRuns: [
        { ...run1, status: "completed" },
        { ...run2, status: "rolled_back" },
        { ...run3, status: "running", startedAt: "2026-11-27T10:00:00.000Z", completedAt: null },
      ],
      fallbackCompletedAt: "2026-11-27T10:00:10.000Z",
      isStreaming: true,
    });

    expect(summary).not.toBeNull();
    expect(summary!.switched).toBe(false);
    expect(summary!.inlineLabel).toBe("Opus 4.6");
    expect(summary!.durationMs).toBeNull();
    expect(summary!.status).toBe("running");
  });

  it("returns null when runId is absent or missing from runs", () => {
    expect(resolveCrossModelTurnSummary({ runId: null, runs: [] })).toBeNull();
    expect(resolveCrossModelTurnSummary({ runId: "missing", runs: [] })).toBeNull();
  });

  it("formats turn durations cleanly in zh-CN and en", () => {
    expect(formatTurnDuration(null, "zh-CN")).toBeNull();
    expect(formatTurnDuration(450, "zh-CN")).toBe("<1 秒");
    expect(formatTurnDuration(450, "en")).toBe("<1s");
    expect(formatTurnDuration(2450, "zh-CN")).toBe("2.5 秒");
    expect(formatTurnDuration(2450, "en")).toBe("2.5s");
    expect(formatTurnDuration(42_000, "zh-CN")).toBe("42 秒");
    expect(formatTurnDuration(75_000, "zh-CN")).toBe("1 分 15 秒");
    expect(formatTurnDuration(75_000, "en")).toBe("1m 15s");
    expect(formatTurnDuration(3_720_000, "zh-CN")).toBe("1 小时 2 分");
  });
});
