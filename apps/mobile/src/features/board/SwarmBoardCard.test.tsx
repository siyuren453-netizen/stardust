import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<EnvironmentProject>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Pressable: ({ children }: { children?: ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => undefined),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => <span data-symbol={props.name} />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/RunningStatusRing", () => ({
  RunningStatusRing: () => <span data-ring="running" />,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => harness.projects,
}));
vi.mock("./BoardSwarmDetailSheet", () => ({
  resolveSwarmMemberToneColors: () => ({
    bg: "#111111",
    fg: "#ffffff",
    dot: "#44cc88",
  }),
}));

import type { BoardSwarmSummary } from "../../custom/panoramicBoard";
import { makeThreadShellFixture } from "../../test-fixtures";
import type { BoardSurface } from "./boardHelpers";
import { SwarmBoardCard } from "./SwarmBoardCard";

const FIXED_NOW_MS = Date.parse("2026-06-01T00:10:00.000Z");

const MOCK_SURFACE = {
  appearance: "dark",
  accentBorderColor: "#4CC38A",
  cardStyle: {},
  tokens: {
    t1: "#F4F6FA",
    t2: "#C2C9D6",
    t3: "#8E97A8",
    line: "#2B2D32",
    seg: "#1E222A",
    lampText: "#7CC4FF",
    statusAccentBg: "#1A2B3C",
  },
} as unknown as BoardSurface;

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

function makeSwarm(overrides: Partial<BoardSwarmSummary> = {}): BoardSwarmSummary {
  const envId = EnvironmentId.make("env-mac");
  return {
    swarmId: "swarm-1",
    environmentId: envId,
    environmentLabel: "Mac Studio",
    conversationId: "conv-1",
    title: "Mobile polish",
    status: "active",
    goalTitle: "Fix mobile audit issues",
    goalLine: null,
    members: [
      {
        name: "worker-1",
        state: "running",
        model: "gpt-6.2-sol",
        brief: null,
        summary: null,
        updatedAt: "2026-06-01T00:08:00.000Z",
      },
    ],
    runningMembers: 1,
    waitingMembers: 0,
    totalMembers: 1,
    tasks: [],
    messageCount: 3,
    updatedAt: "2026-06-01T00:08:00.000Z",
    createdAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  } as BoardSwarmSummary;
}

describe("SwarmBoardCard", () => {
  beforeEach(() => {
    harness.projects = [];
  });

  it("displays linked thread project name and host name in multi-host mode", () => {
    const envId = EnvironmentId.make("env-mac");
    const projectId = ProjectId.make("proj-stardust");
    harness.projects = [makeProject({ environmentId: envId, id: projectId, title: "Stardust" })];
    const matchedThread = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: ThreadId.make("thread-1"),
    });

    const html = renderToStaticMarkup(
      <SwarmBoardCard
        swarm={makeSwarm({ environmentId: envId, environmentLabel: "Mac Studio" })}
        showHost
        matchedThread={matchedThread}
        nowMs={FIXED_NOW_MS}
        surface={MOCK_SURFACE}
        onOpenDetail={vi.fn()}
        onOpenThread={vi.fn()}
      />,
    );

    expect(html).toContain("Stardust · Mac Studio · 1 running");
    expect(html).toContain("3 messages");
  });

  it("renders localized No project for scratch projects and omits host name when single-host", () => {
    const envId = EnvironmentId.make("env-mac");
    const scratchProjectId = ProjectId.make("proj-scratch");
    harness.projects = [
      makeProject({
        environmentId: envId,
        id: scratchProjectId,
        title: "Scratch",
        isScratch: true,
      }),
    ];
    const matchedThread = makeThreadShellFixture({
      environmentId: envId,
      projectId: scratchProjectId,
      id: ThreadId.make("thread-2"),
    });

    const html = renderToStaticMarkup(
      <SwarmBoardCard
        swarm={makeSwarm({ environmentId: envId, environmentLabel: "Mac Studio" })}
        showHost={false}
        matchedThread={matchedThread}
        nowMs={FIXED_NOW_MS}
        surface={MOCK_SURFACE}
        onOpenDetail={vi.fn()}
        onOpenThread={vi.fn()}
      />,
    );

    expect(html).toContain("No project · 1 running");
    expect(html).not.toContain("Mac Studio");
  });
});
