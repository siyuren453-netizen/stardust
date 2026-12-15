import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildHomeProjectScopes,
  collectHomeActiveAssistantThreadKeys,
  extractHomeActiveAssistantThreads,
  extractHomeGlimmerHeroSessions,
  extractHomeGlimmerHeroThreads,
  filterHomeThreadsByAssistantVisibility,
  filterHomeThreadsByScope,
  findHomeProjectScope,
  hasHomeListActivity,
  isAssistantOwnedThread,
  resolveHomeAssistantChatTarget,
  resolveHomeGlimmerStatusEnvironment,
  shouldCollapseHomeQuotaCard,
} from "./homeThreadList";
import { homeListFilterProjects } from "./home-list-filter-menu";
import { makeThreadShellFixture } from "../../test-fixtures";
import { m } from "../../i18n/messages";
import { buildHomeDisplayListItems } from "./glimmerHomeHero";
import { buildThreadListV2Items, buildThreadListV2ListItems } from "../threads/threadListV2";

function makeProject(
  input: Partial<EnvironmentProject> & Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): EnvironmentProject {
  return {
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

function makeThread(
  input: Partial<EnvironmentThreadShell> &
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    archivedAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...input,
  });
}

describe("home project scopes", () => {
  it("filters threads across both scratch hosts while retaining the selected environment boundary", () => {
    const localEnvironmentId = EnvironmentId.make("local");
    const remoteEnvironmentId = EnvironmentId.make("remote");
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: ProjectId.make("scratch-local"),
        title: "No project",
        workspaceRoot: "/local/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("scratch-remote"),
        title: "No project",
        workspaceRoot: "/remote/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("ordinary"),
        title: "No project",
      }),
    ];
    const threads = projects.map((project) =>
      makeThread({
        environmentId: project.environmentId,
        projectId: project.id,
        id: ThreadId.make(`thread-${project.id}`),
        title: project.id,
      }),
    );
    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "separate",
    });
    expect(scopes).toHaveLength(2);
    const scratchScope = scopes.find((scope) => scope.representative.isScratch)!;
    const filtered = buildThreadListV2Items({
      threads,
      environmentId: null,
      projectRefs: scratchScope.projectRefs,
      searchQuery: "",
      now: "2026-06-01T00:00:00.000Z",
    });
    expect(filtered.items.map((item) => item.thread.id).sort()).toEqual(
      threads
        .slice(0, 2)
        .map((thread) => thread.id)
        .sort(),
    );
    const remoteScopes = buildHomeProjectScopes({
      projects,
      environmentId: remoteEnvironmentId,
      projectGroupingMode: "separate",
    });
    const remoteScratch = remoteScopes.find((scope) => scope.representative.isScratch)!;
    expect(remoteScratch.key).toBe(scratchScope.key);
    expect(remoteScratch.projectRefs).toEqual([
      { environmentId: remoteEnvironmentId, projectId: projects[1]!.id },
    ]);
    expect(
      buildThreadListV2Items({
        threads,
        environmentId: remoteEnvironmentId,
        projectRefs: remoteScratch.projectRefs,
        searchQuery: "",
        now: "2026-06-01T00:00:00.000Z",
      }).items.map((item) => item.thread.id),
    ).toEqual([threads[1]!.id]);
  });

  it("only lets drafts on the visible computer and project keep recent settled sessions folded", () => {
    const mac = EnvironmentId.make("mac");
    const windows = EnvironmentId.make("windows");
    const projectId = ProjectId.make("app");
    const input = {
      threads: [],
      pendingTasks: [{ environmentId: windows, projectId }],
      environmentId: mac,
      projectRefs: [{ environmentId: mac, projectId }],
      now: "2026-06-01T00:00:00.000Z",
      settlementEnvironmentIds: new Set([mac]),
      snoozeEnvironmentIds: new Set([mac]),
      queuedThreadKeys: new Set<string>(),
    };
    expect(hasHomeListActivity(input)).toBe(false);
    expect(hasHomeListActivity({ ...input, environmentId: null })).toBe(false);
    expect(hasHomeListActivity({ ...input, projectRefs: null })).toBe(false);
    expect(
      hasHomeListActivity({ ...input, pendingTasks: [{ environmentId: mac, projectId }] }),
    ).toBe(true);
    const settled = makeThread({
      environmentId: mac,
      projectId,
      id: ThreadId.make("done"),
      title: "Done",
      settledOverride: "settled",
    });
    expect(hasHomeListActivity({ ...input, threads: [settled] })).toBe(false);
    expect(
      hasHomeListActivity({
        ...input,
        threads: [settled],
        queuedThreadKeys: new Set(["mac:done"]),
      }),
    ).toBe(true);
  });

  it("keeps repository identity from an older duplicate when the freshness winner lacks it", () => {
    const localEnvironmentId = EnvironmentId.make("environment-local");
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const repositoryIdentity = {
      canonicalKey: "github.com/pingdotgg/t3code",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "git@github.com:pingdotgg/t3code.git",
      },
    };
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: ProjectId.make("project-local"),
        title: "t3code",
        repositoryIdentity,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("project-remote-with-identity"),
        title: "t3code",
        workspaceRoot: "/remote/t3code",
        repositoryIdentity,
        updatedAt: "2026-06-01T00:00:00.000Z",
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("project-remote-fresh"),
        title: "t3code",
        workspaceRoot: "/remote/t3code/",
        updatedAt: "2026-06-02T00:00:00.000Z",
      }),
    ];

    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "repository",
    });

    expect(scopes).toHaveLength(1);
    expect(scopes[0]?.representative.id).toBe(ProjectId.make("project-local"));
    expect(scopes[0]?.projects.map((project) => project.id)).toContain(
      ProjectId.make("project-remote-fresh"),
    );
    expect(scopes[0]?.projectRefs).toHaveLength(3);
  });

  it("does not merge unrelated repositories that share a title", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const projects = ["one", "two"].map((name) =>
      makeProject({
        environmentId,
        id: ProjectId.make(`project-${name}`),
        title: "app",
        repositoryIdentity: {
          canonicalKey: `github.com/example/${name}`,
          locator: {
            source: "git-remote" as const,
            remoteName: "origin",
            remoteUrl: `git@github.com:example/${name}.git`,
          },
        },
      }),
    );

    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "repository",
    });
    expect(scopes).toHaveLength(2);
    expect(homeListFilterProjects(scopes, []).map((project) => project.label)).toEqual([
      "app · /workspaces/project-one",
      "app · /workspaces/project-two",
    ]);
  });

  it("distinguishes same-named projects by host without repeating it on unique names", () => {
    const mac = EnvironmentId.make("mac");
    const pc = EnvironmentId.make("pc");
    const scopes = buildHomeProjectScopes({
      projects: [
        makeProject({ environmentId: mac, id: ProjectId.make("a"), title: "App" }),
        makeProject({
          environmentId: pc,
          id: ProjectId.make("b"),
          title: "App",
          pinnedAt: "2026-06-02T00:00:00Z",
        }),
        makeProject({ environmentId: mac, id: ProjectId.make("c"), title: "Docs" }),
        makeProject({
          environmentId: pc,
          id: ProjectId.make("d"),
          title: "Docs",
          archivedAt: "2026-06-02T00:00:00Z",
        }),
      ],
      environmentId: null,
      projectGroupingMode: "separate",
    });
    expect(
      homeListFilterProjects(scopes, [
        { environmentId: mac, label: "Studio" },
        { environmentId: pc, label: "Laptop" },
      ]).map((project) => project.label),
    ).toEqual(["App · Laptop", "App · Studio", "Docs"]);
  });

  it("prefers an exact scope key over a project ID that collides with it", () => {
    const environmentId = EnvironmentId.make("environment-local");
    const collidingProject = makeProject({
      environmentId,
      id: ProjectId.make("/workspaces/target"),
      title: "Colliding",
      workspaceRoot: "/workspaces/colliding",
    });
    const targetProject = makeProject({
      environmentId,
      id: ProjectId.make("project-target"),
      title: "Target",
      workspaceRoot: "/workspaces/target",
    });
    const scopes = buildHomeProjectScopes({
      projects: [collidingProject, targetProject],
      environmentId: null,
      projectGroupingMode: "separate",
    });
    const targetScope = scopes.find((scope) => scope.title === "Target");
    expect(scopes.map((scope) => scope.title)).toEqual(["Colliding", "Target"]);
    expect(targetScope?.key).toBe("environment-local:/workspaces/target");

    expect(findHomeProjectScope(scopes, "environment-local:/workspaces/target")).toBe(targetScope);
    expect(findHomeProjectScope(scopes, "environment-local:project-target")).toBe(targetScope);
    expect(findHomeProjectScope(scopes, "environment-local:missing")).toBeNull();
    expect(findHomeProjectScope(scopes, null)).toBeNull();
  });

  it("localizes both scratch and literal No project labels through the message resolver", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const projects = [
      makeProject({
        environmentId,
        id: ProjectId.make("scratch"),
        title: "No project",
        isScratch: true,
      }),
      makeProject({
        environmentId,
        id: ProjectId.make("named-no-project"),
        title: "No project",
      }),
      makeProject({
        environmentId,
        id: ProjectId.make("real-project"),
        title: "Stardust",
      }),
    ];
    const resolve = ((message: string) =>
      message.includes("No project") ? "无项目" : message) as Parameters<
      typeof buildHomeProjectScopes
    >[1];
    const scopes = buildHomeProjectScopes(
      { projects, environmentId: null, projectGroupingMode: "separate" },
      resolve,
    );
    expect(scopes.map((scope) => scope.title)).toEqual(["无项目", "无项目", "Stardust"]);
  });

  it("filters out assistant-owned threads by default while keeping regular and delegated threads", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const projectId = ProjectId.make("project-1");
    const regular = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("regular"),
      title: "Fix mobile layout",
    });
    const delegated = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("delegated"),
      title: "Delegated task",
      delegatedFrom: { environmentId, threadId: ThreadId.make("butler"), title: "常驻管家" },
    });
    const delegatedInheritedProfile = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("delegated-inherited"),
      title: "Delegated task with inherited profile",
      assistantProfile: { kind: "butler", preset: "butler", role: "统筹" },
      delegatedFrom: { environmentId, threadId: ThreadId.make("butler"), title: "常驻管家" },
    });
    const butler = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("butler"),
      title: "常驻管家",
      assistantProfile: { kind: "butler", preset: "butler", role: "统筹" },
    });
    const butlerChat = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("butler-chat"),
      title: "管家新对话",
      assistantConversationOf: ThreadId.make("butler"),
    });
    const activeButler = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("butler-running"),
      title: "活跃管家",
      assistantProfile: { kind: "butler", preset: "butler", role: "统筹" },
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: regular.providerInstanceId,
        providerName: "Antigravity",
        lastError: null,
        updatedAt: "2026-04-12T10:00:00.000Z",
      },
    });
    const waitingAssistant = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("assistant-waiting"),
      title: "待审批助手",
      assistantConversationOf: ThreadId.make("butler"),
      hasPendingApprovals: true,
    });
    const all = [
      regular,
      delegated,
      delegatedInheritedProfile,
      butler,
      butlerChat,
      activeButler,
      waitingAssistant,
    ];

    expect(isAssistantOwnedThread(butler)).toBe(true);
    expect(isAssistantOwnedThread(butlerChat)).toBe(true);
    expect(isAssistantOwnedThread(activeButler)).toBe(true);
    expect(isAssistantOwnedThread(regular)).toBe(false);
    expect(isAssistantOwnedThread(delegated)).toBe(false);
    expect(isAssistantOwnedThread(delegatedInheritedProfile)).toBe(false);

    expect(filterHomeThreadsByAssistantVisibility(all, false).map((t) => t.id)).toEqual([
      regular.id,
      delegated.id,
      delegatedInheritedProfile.id,
    ]);
    expect(filterHomeThreadsByAssistantVisibility(all, true).map((t) => t.id)).toEqual([
      regular.id,
      delegated.id,
      delegatedInheritedProfile.id,
      butler.id,
      butlerChat.id,
      activeButler.id,
      waitingAssistant.id,
    ]);

    expect(filterHomeThreadsByScope(all, "sessions").map((t) => t.id)).toEqual([
      regular.id,
      delegated.id,
      delegatedInheritedProfile.id,
    ]);
    expect(filterHomeThreadsByScope(all, "assistants").map((t) => t.id)).toEqual([
      butler.id,
      butlerChat.id,
      activeButler.id,
      waitingAssistant.id,
    ]);

    const activeAssistants = extractHomeActiveAssistantThreads({
      threads: all,
      environmentId,
    });
    expect(activeAssistants.runningAssistants.map((t) => t.id)).toEqual([activeButler.id]);
    expect(activeAssistants.attentionAssistants.map((t) => t.id)).toEqual([waitingAssistant.id]);
    expect([...collectHomeActiveAssistantThreadKeys(activeAssistants)].sort()).toEqual([
      `${environmentId}:${waitingAssistant.id}`,
      `${environmentId}:${activeButler.id}`,
    ]);

    const regularRunning = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("regular-running-hero"),
      title: "普通开发会话",
      runtime: activeButler.runtime,
    });
    const heroSessions = extractHomeGlimmerHeroSessions({
      threads: [regularRunning, activeButler, waitingAssistant],
      environmentId,
      now: "2026-04-12T10:05:00.000Z",
    });
    expect(heroSessions.runningThreads.map((t) => t.id)).toEqual([regularRunning.id]);
    expect(heroSessions.attentionThreads).toEqual([]);
    expect([...heroSessions.heroThreadKeys]).toEqual([`${environmentId}:${regularRunning.id}`]);

    expect(resolveHomeAssistantChatTarget(waitingAssistant, all)).toEqual({
      environmentId: String(environmentId),
      assistantThreadId: String(butler.id),
      conversationThreadId: String(waitingAssistant.id),
      name: "常驻管家",
      role: "统筹",
      preset: "butler",
      isButler: true,
      parentTitle: "常驻管家",
    });

    const heroItems = buildThreadListV2Items({
      threads: [
        makeThread({
          environmentId,
          projectId,
          id: ThreadId.make("regular-running"),
          title: "普通开发会话",
          runtime: activeButler.runtime,
        }),
        activeButler,
        waitingAssistant,
      ],
      environmentId: null,
      projectRefs: null,
      searchQuery: "",
      now: "2026-04-12T10:05:00.000Z",
    });
    const hero = extractHomeGlimmerHeroThreads(
      heroItems.items.map((item) => ({
        type: "v2-thread" as const,
        key: `${item.thread.environmentId}:${item.thread.id}`,
        item,
        hasQueuedMessages: false,
        snoozePresetMinute: undefined,
        snoozeWakeLabelText: undefined,
        timeLabel: "",
        showActiveDivider: false,
        showTrailingDivider: false,
        canMoveUp: false,
        canMoveDown: false,
      })),
    );
    expect(hero.runningThreads.map((t) => t.id)).toEqual([ThreadId.make("regular-running")]);
    expect(hero.attentionThreads).toEqual([]);
  });

  it("does not borrow another online environment in the status bar when the selected environment is offline", () => {
    const offlineHost = EnvironmentId.make("env-offline");
    const onlineHost = EnvironmentId.make("env-online");
    const environments = [
      { environmentId: offlineHost, connection: { phase: "offline" } },
      { environmentId: onlineHost, connection: { phase: "connected" } },
    ] as const;

    expect(resolveHomeGlimmerStatusEnvironment(environments, offlineHost)).toBeNull();
    expect(resolveHomeGlimmerStatusEnvironment(environments, onlineHost)?.environmentId).toBe(
      onlineHost,
    );
    expect(resolveHomeGlimmerStatusEnvironment(environments, null)?.environmentId).toBe(onlineHost);
  });

  it("collapses the home quota card into a compact strip whenever hero or active assistant cards coexist", () => {
    expect(
      shouldCollapseHomeQuotaCard({ hasHeroCard: false, hasActiveAssistantsCard: false }),
    ).toBe(false);
    expect(shouldCollapseHomeQuotaCard({ hasHeroCard: true, hasActiveAssistantsCard: false })).toBe(
      true,
    );
    expect(shouldCollapseHomeQuotaCard({ hasHeroCard: false, hasActiveAssistantsCard: true })).toBe(
      true,
    );
    expect(shouldCollapseHomeQuotaCard({ hasHeroCard: true, hasActiveAssistantsCard: true })).toBe(
      true,
    );
  });
});

describe("recent conversations", () => {
  it("sorts by the displayed activity time across hosts while keeping pins first", () => {
    const firstHost = EnvironmentId.make("first");
    const secondHost = EnvironmentId.make("second");
    const projectId = ProjectId.make("project");
    const now = "2026-06-03T12:00:00.000Z";
    const threads = [
      makeThread({
        environmentId: firstHost,
        projectId,
        id: ThreadId.make("twelve-hours"),
        title: "Twelve hours",
        createdAt: "2026-06-03T00:00:00.000Z",
        latestUserMessageAt: "2026-06-03T00:00:00.000Z",
      }),
      makeThread({
        environmentId: secondHost,
        projectId,
        id: ThreadId.make("two-days"),
        title: "Two days",
        createdAt: "2026-06-01T06:00:00.000Z",
        latestUserMessageAt: "2026-06-01T06:00:00.000Z",
      }),
      makeThread({
        environmentId: secondHost,
        projectId,
        id: ThreadId.make("eight-hours"),
        title: "Eight hours",
        latestUserMessageAt: "2026-06-03T12:00:00.000+08:00",
        activeOrderKey: "zz",
      }),
      makeThread({
        environmentId: firstHost,
        projectId,
        id: ThreadId.make("pinned"),
        title: "Pinned",
        pinnedAt: "2026-06-02T00:00:00.000Z",
      }),
    ];
    const layout = buildThreadListV2Items({ threads, environmentId: null, searchQuery: "", now });
    const display = buildHomeDisplayListItems({
      items: buildThreadListV2ListItems({ items: layout.items, pendingTasks: [] }),
      heroThreadKeys: new Set(),
      showGlimmerHero: true,
      isRainyWindow: false,
      nowMs: Date.parse(now),
    });
    expect(
      display.flatMap((row) =>
        row.type === "v2-thread" ? [[row.item.thread.id, m(row.timeLabel)]] : [],
      ),
    ).toEqual([
      ["pinned", "2d"],
      ["eight-hours", "8h"],
      ["twelve-hours", "12h"],
      ["two-days", "2d"],
    ]);
  });
});
