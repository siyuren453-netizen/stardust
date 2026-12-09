import "../index.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useThreadActions } from "../hooks/useThreadActions";
import { setSidebarGrouping } from "../sidebarProjectFirst";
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

describe("LegacySidebar Direction A project-grouped thread list", () => {
  it.each([
    { theme: "light", width: 236 },
    { theme: "light", width: 208 },
    { theme: "dark", width: 236 },
    { theme: "dark", width: 208 },
  ] as const)(
    "renders flat project group headers with short repo names and omits legacy folder chrome ($theme, $width px)",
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
      const filledProject = makeProject("stardust", "siyuren453-netizen/stardust");
      const emptyProject = makeProject("thesis", "thesis");
      const activeThread = makeThreadFixture({
        environmentId: envId,
        id: ThreadId.make("thread-1"),
        projectId: filledProject.id,
        title: "Align sidebar thread row",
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

      const list = screen.container.querySelector<HTMLElement>("[data-a-thread-list]");
      expect(list).not.toBeNull();
      // Empty projects and owner prefixes are omitted; only short repo name + count is rendered.
      const groupHeads = [...list!.querySelectorAll<HTMLElement>(".a-group-head")];
      expect(groupHeads).toHaveLength(1);
      expect(groupHeads[0]!.textContent).toContain("stardust");
      expect(groupHeads[0]!.textContent).not.toContain("siyuren453");
      expect(groupHeads[0]!.querySelector("[data-a-filter-trigger]")).not.toBeNull();

      // Legacy folder guide lines and collapsible folder buttons are removed.
      expect(list!.querySelector("[data-shell-folder-list]")).toBeNull();
      const threadTitle = screen.getByTestId("thread-title-thread-1");
      await expect.element(threadTitle).toBeVisible();
      const row = screen.getByTestId("thread-row-thread-1").element();
      expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(
        screen.container.querySelector<HTMLElement>("[data-app-sidebar]")!.getBoundingClientRect()
          .right + 1,
      );
    },
  );

  it("opens the compact filter popover from the first project header and switches to archived mode", async () => {
    await page.viewport(1280, 800);
    const envId = EnvironmentId.make("local");
    const project = makeProject("stardust", "stardust");
    const activeThread = makeThreadFixture({
      environmentId: envId,
      id: ThreadId.make("thread-live"),
      projectId: project.id,
      title: "Live thread",
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    });

    vi.mocked(useProjects).mockReturnValue([project]);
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
          style={{ "--sidebar-width": "252px" } as React.CSSProperties}
        >
          <Sidebar side="left" collapsible="none" data-app-sidebar="">
            <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </Sidebar>
        </SidebarProvider>
      </CommandDialog>,
    );

    const filterTrigger =
      screen.container.querySelector<HTMLButtonElement>("[data-a-filter-trigger]")!;
    expect(filterTrigger).not.toBeNull();
    await userEvent.click(filterTrigger);
    const archivedOption = page.getByRole("menuitemradio", { name: /Archived|已归档/i });
    await expect.element(archivedOption).toBeVisible();
    await userEvent.click(archivedOption);
    await expect.element(page.getByText(/No archived threads|暂无已归档/i)).toBeVisible();
  });
});
