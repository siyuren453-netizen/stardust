import "../index.css";

import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { uiText } from "../i18n";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useThreadActions } from "../hooks/useThreadActions";
import { setSidebarGrouping } from "../sidebarProjectFirst";
import { useThreadPlacementStore } from "../sidebarThreadPlacement";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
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

function makeProject(id: string, title: string): Project {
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
  };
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
});
