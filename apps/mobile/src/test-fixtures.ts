import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  UsageLimitSourceId,
  type ServerProvider,
  type UsageLimitSourceSnapshots,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const DEFAULT_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export function makeRawThreadShell(
  input: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const id = input.id ?? ThreadId.make("thread-test");
  const providerInstanceId = input.providerInstanceId ?? ProviderInstanceId.make("codex");
  const now = DateTime.makeUnsafe(DEFAULT_TIMESTAMP);
  return {
    id,
    projectId: ProjectId.make("project-test"),
    title: "Thread",
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "mobile",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...input,
  };
}

export function makeThreadShellFixture(
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  const environmentId = overrides.environmentId ?? EnvironmentId.make("environment-test");
  const raw = makeRawThreadShell({
    id: overrides.id,
    projectId: overrides.projectId,
    title: overrides.title,
    providerInstanceId: overrides.providerInstanceId,
    modelSelection: overrides.modelSelection,
    runtimeMode: overrides.runtimeMode,
    interactionMode: overrides.interactionMode,
    branch: overrides.branch,
    worktreePath: overrides.worktreePath,
  });
  return { ...presentThreadShell(environmentId, raw), ...overrides };
}

export function makeMagpieQuotaFixture() {
  const checkedAt = "2026-11-29T18:00:00.000Z";
  const instanceId = ProviderInstanceId.make("codex");
  const providerDefaults = {
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    checkedAt,
    availability: "available",
    auth: { status: "authenticated" },
    models: [],
    slashCommands: [],
    skills: [],
  } as const;
  const providers = [
    {
      ...providerDefaults,
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex (Magpie 智能换号)",
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
    },
    {
      ...providerDefaults,
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      usageLimits: {
        checkedAt,
        windows: [{ id: "gemini-5h", kind: "session", label: "Gemini · 5-hour", usedPercent: 4 }],
      },
    },
  ] satisfies ServerProvider[];
  const usageLimitSources = [
    {
      id: UsageLimitSourceId.make("magpie-quotas"),
      kind: "cliproxy",
      label: "Magpie",
      checkedAt,
      accounts: [0, 10, 20, 30, 40].map((usedPercent, index) => ({
        id: `business-${index}`,
        driver: ProviderDriverKind.make("codex"),
        plan: "ChatGPT Business",
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: `primary-${index}`,
              kind: "session" as const,
              label: "Session",
              usedPercent,
              resetsAt: "2026-11-29T21:00:00.000Z",
            },
            {
              id: `secondary-${index}`,
              kind: "weekly" as const,
              label: "Weekly",
              usedPercent: usedPercent + 10,
              resetsAt: "2026-12-03T18:00:00.000Z",
            },
          ],
        },
      })),
    },
  ] satisfies UsageLimitSourceSnapshots;
  return { providers, usageLimitSources, instanceId, now: Date.parse(checkedAt) };
}
