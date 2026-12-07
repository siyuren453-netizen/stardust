import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  formatOverviewLocationLabel,
  overviewActivity,
  readThreadProjectionOnce,
  resolveOverviewProjectLabel,
  resolveOverviewThreadProviderVisual,
  summarizeAttentionThread,
  type ThreadProjectionSnapshotState,
} from "./overviewActivity";

function makeShell(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make("thread-1"),
    projectId: ProjectId.make("proj-1"),
    title: "Fix latency",
    providerInstanceId: ProviderInstanceId.make("prov-1"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("prov-1"),
      model: "claude-opus-4",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make("thread-1"),
      sideChat: false,
      workflowStep: false,
    },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:10:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("overviewActivity attention summaries & on-demand projection loading", () => {
  it("derives lightweight attention summaries solely from shell metadata", () => {
    const failedShell = makeShell({
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("prov-1"),
        providerName: "Claude",
        lastError: "  Rate limit reached\nplease retry later  ",
        updatedAt: "2026-12-05T00:12:00.000Z",
      },
    });
    expect(summarizeAttentionThread(failedShell, "Stardust")).toEqual({
      kind: "error",
      description: "Stardust",
      errorDetail: "Rate limit reached please retry later",
      canReviewInline: false,
      timestamp: "2026-12-05T00:10:00.000Z",
    });

    const approvalShell = makeShell({
      hasPendingApprovals: true,
      pendingRequestCreatedAt: "2026-12-05T00:15:00.000Z",
    });
    expect(summarizeAttentionThread(approvalShell, "Glimmer Mobile")).toEqual({
      kind: "approval",
      description: "Glimmer Mobile",
      errorDetail: null,
      canReviewInline: true,
      timestamp: "2026-12-05T00:15:00.000Z",
    });

    const userInputShell = makeShell({
      hasPendingUserInput: true,
      source: {
        latestVisibleMessage: {
          text: "Which branch should I deploy from?",
        },
      } as unknown as EnvironmentThreadShell["source"],
    });
    expect(summarizeAttentionThread(userInputShell, null)).toEqual({
      kind: "user_input",
      description: "Which branch should I deploy from?",
      errorDetail: null,
      canReviewInline: false,
      timestamp: "2026-12-05T00:10:00.000Z",
    });

    const grouped = overviewActivity([failedShell, approvalShell, userInputShell]);
    expect(grouped.waiting).toHaveLength(3);
    expect(grouped.running).toHaveLength(0);
  });

  it("resolves provider driver/iconUrl from providers catalog and formats project/host location labels", () => {
    const customInstanceId = ProviderInstanceId.make("inst-custom-123");
    const shell = makeShell({
      providerInstanceId: customInstanceId,
      modelSelection: {
        instanceId: customInstanceId,
        model: "claude-opus-4",
      },
    });

    expect(
      resolveOverviewThreadProviderVisual(
        [
          {
            instanceId: customInstanceId,
            driver: ProviderDriverKind.make("acpRegistry"),
            iconUrl: "https://example.test/devin.svg",
          },
        ],
        shell,
      ),
    ).toEqual({
      provider: "acpRegistry",
      iconUrl: "https://example.test/devin.svg",
    });

    expect(resolveOverviewThreadProviderVisual([], shell)).toEqual({
      provider: "claudeAgent",
    });

    expect(resolveOverviewProjectLabel(null)).toBe("No project");
    expect(resolveOverviewProjectLabel({ title: "Scratch", isScratch: true })).toBe("No project");
    expect(resolveOverviewProjectLabel({ title: "Stardust", isScratch: false })).toBe("Stardust");
    expect(
      formatOverviewLocationLabel({
        project: { title: "Stardust", isScratch: false },
        environmentLabel: "Mac Studio",
        hasMultipleEnvironments: true,
      }),
    ).toBe("Stardust · Mac Studio");
    expect(
      formatOverviewLocationLabel({
        project: { title: "Scratch", isScratch: true },
        environmentLabel: "Mac Studio",
        hasMultipleEnvironments: true,
      }),
    ).toBe("No project · Mac Studio");
    expect(
      formatOverviewLocationLabel({
        project: { title: "Stardust", isScratch: false },
        environmentLabel: "Mac Studio",
        hasMultipleEnvironments: false,
      }),
    ).toBe("Stardust");
  });

  it("unsubscribes immediately after receiving a projection synchronously or asynchronously", async () => {
    const fakeProjection = {
      thread: { id: "thread-1" },
    } as unknown as OrchestrationV2ThreadProjection;
    const syncUnsub = vi.fn();
    const syncResult = await readThreadProjectionOnce({
      subscribe(listener) {
        listener({ status: "live", data: Option.some(fakeProjection) });
        return syncUnsub;
      },
    });
    expect(syncResult).toBe(fakeProjection);
    expect(syncUnsub).toHaveBeenCalledTimes(1);

    let emit: ((state: ThreadProjectionSnapshotState) => void) | null = null;
    const asyncUnsub = vi.fn();
    const pending = readThreadProjectionOnce({
      subscribe(listener) {
        emit = listener;
        listener({ status: "loading", data: Option.none() });
        return asyncUnsub;
      },
    });
    expect(asyncUnsub).not.toHaveBeenCalled();
    emit!({ status: "live", data: Option.some(fakeProjection) });
    await expect(pending).resolves.toBe(fakeProjection);
    expect(asyncUnsub).toHaveBeenCalledTimes(1);
  });

  it("releases subscription and resolves null on deleted status or timeout", async () => {
    const deletedUnsub = vi.fn();
    const deletedResult = await readThreadProjectionOnce({
      subscribe(listener) {
        listener({ status: "deleted", data: Option.none() });
        return deletedUnsub;
      },
    });
    expect(deletedResult).toBeNull();
    expect(deletedUnsub).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    const timeoutUnsub = vi.fn();
    const timedOut = readThreadProjectionOnce(
      {
        subscribe(listener) {
          listener({ status: "loading", data: Option.none() });
          return timeoutUnsub;
        },
      },
      500,
    );
    vi.advanceTimersByTime(500);
    await expect(timedOut).resolves.toBeNull();
    expect(timeoutUnsub).toHaveBeenCalledTimes(1);
  });
});
