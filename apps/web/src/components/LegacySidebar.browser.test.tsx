import "../index.css";

import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { uiText } from "../i18n";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useThreadActions } from "../hooks/useThreadActions";
import { setSidebarGrouping } from "../sidebarProjectFirst";
import { useThreadPlacementStore } from "../sidebarThreadPlacement";
import { useProjects, useQuietThreadShells } from "../state/entities";
import {
  type EnvironmentPresentation,
  useEnvironment,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { useUiStateStore } from "../uiStateStore";
import LegacySidebar from "./LegacySidebar";
import { CommandDialog } from "./ui/command";
import { Sidebar, SidebarProvider } from "./ui/sidebar";

vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../lib/archivedThreadsState", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadActions", { spy: true });
vi.mock("../state/desktopUpdate", () => ({
  useDesktopUpdateState: () => null,
}));
vi.mock("../state/terminalSessions", () => ({
  useThreadRunningTerminalIds: () => [],
}));
vi.mock("../portDiscoveryState", () => ({
  useThreadDiscoveredPorts: () => [],
}));
vi.mock("../state/threads", async (original) => {
  const actual = await original<typeof import("../state/threads")>();
  return {
    ...actual,
    useEnvironmentThread: () => null,
  };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));
vi.mock("./sidebar/WorkbenchInbox", () => ({
  WorkbenchInbox: () => null,
}));
vi.mock("../custom/SidebarBotsSection", () => ({
  SidebarBotsSection: () => null,
}));
vi.mock("../custom/SidebarPersonalDeck", () => ({
  SidebarPersonalDeck: () => null,
}));
vi.mock("../custom/WorkspaceSpaceSwitcher", () => ({
  WorkspaceSpaceSegmentedBar: () => null,
  WorkspaceChatSpaceView: () => null,
}));

function makeProject(id: string, title: string, overrides?: Partial<Project>): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

function makeEnvironmentPresentation(input: {
  readonly id: EnvironmentId;
  readonly label: string;
  readonly isPrimary?: boolean;
  readonly platform?: "win32" | "darwin" | "linux";
  readonly machineKind?: "desktop" | "mac-mini" | "laptop" | "server";
}): EnvironmentPresentation {
  return {
    environmentId: input.id,
    label: input.label,
    displayUrl: input.isPrimary ? null : "https://mac.example.test",
    relayManaged: !input.isPrimary,
    entry: {
      enabled: true,
      target: input.isPrimary
        ? { _tag: "PrimaryConnectionTarget", label: input.label }
        : { _tag: "DirectConnectionTarget", label: input.label },
    },
    connection: { phase: "connected", error: null, traceId: null },
    serverConfig: {
      environment: {
        environmentId: input.id,
        label: input.label,
        platform: input.platform ?? (input.isPrimary ? "win32" : "darwin"),
        machineKind: input.machineKind ?? (input.isPrimary ? "desktop" : "mac-mini"),
      },
    },
    refusedRouteIds: [],
  } as unknown as EnvironmentPresentation;
}

describe("LegacySidebar empty project row alignment", () => {
  it.each([
    { theme: "light", width: 236 },
    { theme: "light", width: 208 },
    { theme: "dark", width: 236 },
    { theme: "dark", width: 208 },
  ] as const)(
    "aligns the empty state text with thread titles and omits the guide line ($theme, $width px)",
    async ({ theme, width }) => {
      await page.viewport(1280, 800);

      const root = document.documentElement;
      const previousThemeId = root.getAttribute("data-theme-id");
      const hadDark = root.classList.contains("dark");
      const previousUiState = useUiStateStore.getState();

      root.setAttribute("data-theme-id", "stardust");
      root.classList.toggle("dark", theme === "dark");
      setSidebarGrouping("project");
      useUiStateStore.setState({ projectExpandedById: {} });

      using _cleanup = {
        [Symbol.dispose]: () => {
          if (previousThemeId === null) root.removeAttribute("data-theme-id");
          else root.setAttribute("data-theme-id", previousThemeId);
          root.classList.toggle("dark", hadDark);
          useUiStateStore.setState(previousUiState, true);
        },
      };

      const envId = EnvironmentId.make("local");
      const filledProject = makeProject("stardust", "stardust");
      const emptyProject = makeProject("thesis", "thesis");
      const activeThread = makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("thread-1"),
        projectId: filledProject.id,
        title: "Align sidebar empty state",
        createdAt: "2026-12-04T00:00:00.000Z",
        updatedAt: "2026-12-04T00:00:00.000Z",
      });

      vi.mocked(useProjects).mockReturnValue([filledProject, emptyProject]);
      vi.mocked(useQuietThreadShells).mockReturnValue([activeThread]);
      vi.mocked(usePrimaryEnvironmentId).mockReturnValue(envId);
      vi.mocked(useEnvironments).mockReturnValue({
        isReady: true,
        networkStatus: "online",
        environments: [],
        presentationById: new Map(),
      });
      vi.mocked(useArchivedThreadSnapshots).mockReturnValue({
        snapshots: [],
        error: null,
        isLoading: false,
        refresh: vi.fn(),
      });
      vi.mocked(useNewThreadHandler).mockReturnValue(vi.fn().mockResolvedValue(null) as never);
      vi.mocked(useThreadActions).mockReturnValue({
        archiveThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
        unarchiveThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
        deleteThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
        markThreadUnread: vi.fn(),
      } as never);

      await using screen = await render(
        <CommandDialog open={false}>
          <SidebarProvider
            data-glimmer-shell=""
            style={{ "--sidebar-width": `${width}px` } as React.CSSProperties}
          >
            <Sidebar side="left" collapsible="none" data-app-sidebar="">
              <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
            </Sidebar>
          </SidebarProvider>
        </CommandDialog>,
      );

      const filledProjectButton = screen.getByRole("button", { name: /^stardust/ });
      const emptyProjectButton = screen.getByRole("button", { name: /^thesis/ });
      await expect.element(filledProjectButton).toBeVisible();
      await expect.element(emptyProjectButton).toBeVisible();

      if (filledProjectButton.element().getAttribute("aria-expanded") !== "true") {
        await userEvent.click(filledProjectButton);
      }
      if (emptyProjectButton.element().getAttribute("aria-expanded") !== "true") {
        await userEvent.click(emptyProjectButton);
      }

      const threadTitle = screen.getByTestId("thread-title-thread-1");
      const emptyLabel = screen.getByText(uiText("No conversations yet"));
      await expect.element(threadTitle).toBeVisible();
      await expect.element(emptyLabel).toBeVisible();

      const threadTitleRect = threadTitle.element().getBoundingClientRect();
      const emptyLabelRect = emptyLabel.element().getBoundingClientRect();
      const sidebarRect = screen.container
        .querySelector<HTMLElement>("[data-app-sidebar]")!
        .getBoundingClientRect();

      expect(Math.abs(emptyLabelRect.left - threadTitleRect.left)).toBeLessThanOrEqual(2);
      expect(emptyLabelRect.right).toBeLessThanOrEqual(sidebarRect.right);
      expect(emptyLabelRect.height).toBeLessThanOrEqual(24);

      const emptyFolderList = emptyLabel.element().closest<HTMLElement>("[data-shell-folder-list]");
      const filledFolderList = threadTitle
        .element()
        .closest<HTMLElement>("[data-shell-folder-list]");
      expect(emptyFolderList).not.toBeNull();
      expect(filledFolderList).not.toBeNull();

      expect(getComputedStyle(emptyFolderList!, "::before").content).toBe("none");
      expect(getComputedStyle(filledFolderList!, "::before").content).toBe('""');
    },
  );

  it("keeps the folder guide line 1px wide even when a custom theme styles :has(>li[data-thread-item])::before", async () => {
    const style = document.createElement("style");
    style.textContent =
      ':has(>li[data-thread-item])::before { content: "Recents"; display: block; padding: 12px 14px 4px; }';
    document.head.append(style);
    try {
      await using screen = await render(
        <CommandDialog open={false}>
          <SidebarProvider
            data-glimmer-shell=""
            style={{ "--sidebar-width": "260px" } as React.CSSProperties}
          >
            <Sidebar side="left" collapsible="none" data-app-sidebar="">
              <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
            </Sidebar>
          </SidebarProvider>
        </CommandDialog>,
      );

      const filledProjectButton = screen.getByRole("button", { name: /^stardust/ });
      await expect.element(filledProjectButton).toBeVisible();
      if (filledProjectButton.element().getAttribute("aria-expanded") !== "true") {
        await userEvent.click(filledProjectButton);
      }

      const threadTitle = screen.getByTestId("thread-title-thread-1");
      await expect.element(threadTitle).toBeVisible();
      const filledFolderList = threadTitle
        .element()
        .closest<HTMLElement>("[data-shell-folder-list]")!;
      const beforeStyle = getComputedStyle(filledFolderList, "::before");
      expect(beforeStyle.content).toBe('""');
      expect(Number.parseFloat(beforeStyle.width)).toBeLessThanOrEqual(1.5);
      expect(Number.parseFloat(beforeStyle.paddingLeft)).toBe(0);
      expect(Number.parseFloat(beforeStyle.paddingRight)).toBe(0);
    } finally {
      style.remove();
    }
  });

  it("shows real project names in category grouping and for manually moved threads instead of literal 'Original folder'", async () => {
    const previousUiState = useUiStateStore.getState();
    const previousPlacements = useThreadPlacementStore.getState().placements;
    using _cleanup = {
      [Symbol.dispose]: () => {
        setSidebarGrouping("project");
        useUiStateStore.setState(previousUiState, true);
        useThreadPlacementStore.setState({ placements: previousPlacements });
      },
    };

    const envId = EnvironmentId.make("local");
    const alphaProject = makeProject("alpha", "Project Alpha");
    const betaProject = makeProject("beta", "Project Beta");
    const movedThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("moved-thread"),
      projectId: alphaProject.id,
      title: "Release migration plan",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });
    const betaThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("beta-thread"),
      projectId: betaProject.id,
      title: "Fix styling bug",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });

    vi.mocked(useProjects).mockReturnValue([alphaProject, betaProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([movedThread, betaThread]);
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(envId);
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      networkStatus: "online",
      environments: [],
      presentationById: new Map(),
    });
    vi.mocked(useArchivedThreadSnapshots).mockReturnValue({
      snapshots: [],
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });
    vi.mocked(useNewThreadHandler).mockReturnValue(vi.fn().mockResolvedValue(null) as never);
    vi.mocked(useThreadActions).mockReturnValue({
      archiveThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
      unarchiveThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
      deleteThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
      markThreadUnread: vi.fn(),
    } as never);

    // 1. Project grouping with a manually moved thread displays the original project's real name.
    const movedKey = scopedThreadKey(scopeThreadRef(envId, movedThread.id));
    setSidebarGrouping("project");
    useThreadPlacementStore.setState({
      placements: { [movedKey]: `${envId}:/projects/beta` },
    });
    useUiStateStore.setState({ projectExpandedById: {} });

    await using screen = await render(
      <CommandDialog open={false}>
        <SidebarProvider
          data-glimmer-shell=""
          style={{ "--sidebar-width": "260px" } as React.CSSProperties}
        >
          <Sidebar side="left" collapsible="none" data-app-sidebar="">
            <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </Sidebar>
        </SidebarProvider>
      </CommandDialog>,
    );

    const betaButton = screen.getByRole("button", { name: /^Project Beta/ });
    if (betaButton.element().getAttribute("aria-expanded") !== "true") {
      await userEvent.click(betaButton);
    }
    const movedRow = screen.getByTestId("thread-row-moved-thread");
    await expect.element(movedRow).toBeVisible();
    expect(movedRow.element().querySelector("[data-moved-origin-project]")?.textContent).toBe(
      "Project Alpha",
    );
    expect(movedRow.element().textContent).not.toContain(uiText("Original folder"));
    expect(movedRow.element().querySelector("[data-sidebar-project-name]")).toBeNull();

    // 2. Category grouping shows each thread's real project name in the detail row.
    useThreadPlacementStore.setState({ placements: {} });
    setSidebarGrouping("category");
    await screen.rerender(
      <CommandDialog open={false}>
        <SidebarProvider
          data-glimmer-shell=""
          style={{ "--sidebar-width": "260px" } as React.CSSProperties}
        >
          <Sidebar side="left" collapsible="none" data-app-sidebar="">
            <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </Sidebar>
        </SidebarProvider>
      </CommandDialog>,
    );

    for (const name of [/^Development/, /^Unsorted/]) {
      const categoryButton = screen.getByRole("button", { name });
      await expect.element(categoryButton).toBeVisible();
      if (categoryButton.element().getAttribute("aria-expanded") !== "true") {
        await userEvent.click(categoryButton);
      }
    }
    const categorizedRow = screen.getByTestId("thread-row-beta-thread");
    await expect.element(categorizedRow).toBeVisible();
    expect(categorizedRow.element().querySelector("[data-sidebar-project-name]")?.textContent).toBe(
      "Project Beta",
    );
  });

  it("shows machine labels for projects and mixed-project remote threads only when multiple environments are connected", async () => {
    using _locale = testUiLocale("zh-CN");
    await page.viewport(1280, 800);

    const root = document.documentElement;
    const previousThemeId = root.getAttribute("data-theme-id");
    const hadDark = root.classList.contains("dark");
    const previousUiState = useUiStateStore.getState();

    root.setAttribute("data-theme-id", "stardust");
    root.classList.remove("dark");
    setSidebarGrouping("project");
    useUiStateStore.setState({ projectExpandedById: {} });

    using _cleanup = {
      [Symbol.dispose]: () => {
        if (previousThemeId === null) root.removeAttribute("data-theme-id");
        else root.setAttribute("data-theme-id", previousThemeId);
        root.classList.toggle("dark", hadDark);
        useUiStateStore.setState(previousUiState, true);
        vi.mocked(useEnvironment).mockReset();
      },
    };

    const localEnvId = EnvironmentId.make("local");
    const macEnvId = EnvironmentId.make("mac");
    const localEnv = makeEnvironmentPresentation({
      id: localEnvId,
      label: "DESKTOP-GKL51MT",
      isPrimary: true,
      platform: "win32",
      machineKind: "desktop",
    });
    const macEnv = makeEnvironmentPresentation({
      id: macEnvId,
      label: "rensiyu的Mac Mini",
      isPrimary: false,
      platform: "darwin",
      machineKind: "mac-mini",
    });

    const sharedRepo = {
      canonicalKey: "github.com/acme/stardust",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/stardust.git",
      },
      displayName: "acme/stardust",
    };
    const longRepo = {
      canonicalKey: "github.com/acme/very-long-repository-workspace-name",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/very-long-repository-workspace-name.git",
      },
      displayName: "acme/very-long-repository-workspace-name",
    };

    const winOnlyProject = makeProject("win-only", "win-only", { environmentId: localEnvId });
    const macOnlyProject = makeProject("mac-only", "mac-only", {
      environmentId: macEnvId,
      workspaceRoot: "/Users/rensiyu/mac-only",
    });
    const mergedLocalProject = makeProject("stardust-win", "stardust", {
      environmentId: localEnvId,
      workspaceRoot: "C:/work/stardust",
      repositoryIdentity: sharedRepo,
    });
    const mergedMacProject = makeProject("stardust-mac", "stardust", {
      environmentId: macEnvId,
      workspaceRoot: "/Users/rensiyu/stardust",
      repositoryIdentity: sharedRepo,
    });
    const longLocalProject = makeProject("long-win", "very-long-repository-workspace-name", {
      environmentId: localEnvId,
      workspaceRoot: "C:/work/very-long-repository-workspace-name",
      repositoryIdentity: longRepo,
    });
    const longMacProject = makeProject("long-mac", "very-long-repository-workspace-name", {
      environmentId: macEnvId,
      workspaceRoot: "/Users/rensiyu/very-long-repository-workspace-name",
      repositoryIdentity: longRepo,
    });

    const winOnlyThread = makeThreadFixture({
      environmentId: localEnvId,
      id: ThreadId.make("win-only-thread"),
      projectId: winOnlyProject.id,
      title: "本地任务",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });
    const macOnlyThread = makeThreadFixture({
      environmentId: macEnvId,
      id: ThreadId.make("mac-only-thread"),
      projectId: macOnlyProject.id,
      title: "Mac 独有任务",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });
    const mergedLocalThread = makeThreadFixture({
      environmentId: localEnvId,
      id: ThreadId.make("merged-local-thread"),
      projectId: mergedLocalProject.id,
      title: "本机会话",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });
    const mergedMacThread = makeThreadFixture({
      environmentId: macEnvId,
      id: ThreadId.make("merged-mac-thread"),
      projectId: mergedMacProject.id,
      title: "Mac 远程会话",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });

    const envMap = new Map<EnvironmentId, EnvironmentPresentation>([
      [localEnvId, localEnv],
      [macEnvId, macEnv],
    ]);

    vi.mocked(useProjects).mockReturnValue([
      winOnlyProject,
      macOnlyProject,
      mergedLocalProject,
      mergedMacProject,
      longLocalProject,
      longMacProject,
    ]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      winOnlyThread,
      macOnlyThread,
      mergedLocalThread,
      mergedMacThread,
    ]);
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(localEnvId);
    vi.mocked(useEnvironment).mockImplementation((id) => (id ? (envMap.get(id) ?? null) : null));
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      networkStatus: "online",
      environments: [localEnv, macEnv],
      presentationById: envMap,
    });
    vi.mocked(useArchivedThreadSnapshots).mockReturnValue({
      snapshots: [],
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });
    vi.mocked(useNewThreadHandler).mockReturnValue(vi.fn().mockResolvedValue(null) as never);
    vi.mocked(useThreadActions).mockReturnValue({
      archiveThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
      unarchiveThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
      deleteThread: vi.fn().mockResolvedValue({ _tag: "Success" }),
      markThreadUnread: vi.fn(),
    } as never);

    const renderSidebar = (width: number) => (
      <CommandDialog open={false}>
        <SidebarProvider
          data-glimmer-shell=""
          style={{ "--sidebar-width": `${width}px` } as React.CSSProperties}
        >
          <Sidebar side="left" collapsible="none" data-app-sidebar="">
            <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </Sidebar>
        </SidebarProvider>
      </CommandDialog>
    );

    await using screen = await render(renderSidebar(245));

    const winButton = screen.getByRole("button", { name: /^win-only/ });
    const macButton = screen.getByRole("button", { name: /^mac-only/ });
    const mergedButton = screen.getByRole("button", { name: /^stardust/ });
    const longButton = screen.getByRole("button", { name: /^very-long-repository-workspace-/ });

    await expect.element(winButton).toBeVisible();
    await expect.element(macButton).toBeVisible();
    await expect.element(mergedButton).toBeVisible();
    await expect.element(longButton).toBeVisible();

    const winTag = winButton.element().querySelector<HTMLElement>("[data-project-machine]");
    const macTag = macButton.element().querySelector<HTMLElement>("[data-project-machine]");
    const mergedTag = mergedButton.element().querySelector<HTMLElement>("[data-project-machine]");
    const longName = longButton.element().querySelector<HTMLElement>("[data-project-name]");
    const longTag = longButton.element().querySelector<HTMLElement>("[data-project-machine]");

    expect(winTag?.textContent).toBe("本机");
    expect(winTag?.getAttribute("aria-label")).toBe("本机 · DESKTOP-GKL51MT");
    expect(macTag?.textContent).toBe("rensiyu的Mac Mini");
    expect(macTag?.getAttribute("aria-label")).toBe("rensiyu的Mac Mini");
    expect(mergedTag?.textContent).toBe("本机 + rensiyu的Mac Mini");
    expect(mergedTag?.getAttribute("aria-label")).toBe(
      "本机 · DESKTOP-GKL51MT + rensiyu的Mac Mini",
    );

    // Hovering a project row must keep its machine tag visible and clear of the new-thread action.
    await userEvent.hover(longButton);
    expect(Number.parseFloat(getComputedStyle(longTag!).opacity)).toBe(1);
    const longNewThreadBtn = longButton
      .element()
      .parentElement?.querySelector<HTMLElement>('[data-testid="new-thread-button"]');
    expect(longNewThreadBtn).not.toBeNull();
    expect(longTag!.getBoundingClientRect().right).toBeLessThanOrEqual(
      longNewThreadBtn!.getBoundingClientRect().left + 1,
    );

    // Long project names stay prioritized over the machine tag and never overlap it.
    const longNameRect = longName!.getBoundingClientRect();
    const longTagRect = longTag!.getBoundingClientRect();
    expect(longNameRect.width).toBeGreaterThan(longTagRect.width);
    expect(longNameRect.right).toBeLessThanOrEqual(longTagRect.left + 0.5);

    // Expand each project to verify thread row indicators.
    for (const button of [winButton, macButton, mergedButton]) {
      if (button.element().getAttribute("aria-expanded") !== "true") {
        await userEvent.click(button);
      }
    }

    const winThreadRow = screen.getByTestId("thread-row-win-only-thread");
    const macThreadRow = screen.getByTestId("thread-row-mac-only-thread");
    const mergedLocalRow = screen.getByTestId("thread-row-merged-local-thread");
    const mergedMacRow = screen.getByTestId("thread-row-merged-mac-thread");

    await expect.element(mergedMacRow).toBeVisible();
    expect(winThreadRow.element().querySelector("[data-thread-machine]")).toBeNull();
    // Single-machine remote projects already display the machine on the project row.
    expect(macThreadRow.element().querySelector("[data-thread-machine]")).toBeNull();
    expect(mergedLocalRow.element().querySelector("[data-thread-machine]")).toBeNull();

    const remoteMachineTag = mergedMacRow
      .element()
      .querySelector<HTMLElement>("[data-thread-machine]");
    expect(remoteMachineTag).not.toBeNull();
    expect(remoteMachineTag?.textContent).toBe("rensiyu的Mac Mini");
    expect(remoteMachineTag?.getAttribute("aria-label")).toBe("rensiyu的Mac Mini");
    expect(remoteMachineTag?.querySelector("svg")).not.toBeNull();

    const detailRect = mergedMacRow
      .element()
      .querySelector<HTMLElement>(".shell-thread-detail")!
      .getBoundingClientRect();
    const statusRect = mergedMacRow
      .element()
      .querySelector<HTMLElement>(".shell-thread-status")!
      .getBoundingClientRect();
    const machineRect = remoteMachineTag!.getBoundingClientRect();
    const timeRect = mergedMacRow
      .element()
      .querySelector<HTMLElement>(".shell-thread-time")!
      .getBoundingClientRect();

    expect(statusRect.right).toBeLessThanOrEqual(machineRect.left + 0.5);
    expect(machineRect.right).toBeLessThanOrEqual(timeRect.left + 0.5);
    expect(timeRect.right).toBeLessThanOrEqual(detailRect.right + 0.5);

    // Single-environment setup hides all machine labels cleanly.
    const singleEnvMap = new Map<EnvironmentId, EnvironmentPresentation>([[localEnvId, localEnv]]);
    vi.mocked(useProjects).mockReturnValue([winOnlyProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([winOnlyThread]);
    vi.mocked(useEnvironment).mockImplementation((id) =>
      id ? (singleEnvMap.get(id) ?? null) : null,
    );
    vi.mocked(useEnvironments).mockReturnValue({
      isReady: true,
      networkStatus: "online",
      environments: [localEnv],
      presentationById: singleEnvMap,
    });

    await screen.rerender(renderSidebar(245));
    await expect.element(screen.getByRole("button", { name: /^win-only/ })).toBeVisible();
    expect(screen.container.querySelector("[data-project-machine]")).toBeNull();
    expect(screen.container.querySelector("[data-thread-machine]")).toBeNull();
  });
});
