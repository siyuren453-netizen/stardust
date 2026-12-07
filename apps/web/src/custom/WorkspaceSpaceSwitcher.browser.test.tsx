import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { WorkspaceChatSpaceView } from "./WorkspaceSpaceSwitcher";
import {
  __resetWorkspaceSpacesForTests,
  assignThreadToChatFolder,
  createChatSpaceFolder,
} from "./workspaceSpaces";

vi.mock("../state/entities", { spy: true });

describe("WorkspaceChatSpaceView", () => {
  it("displays each conversation's owning project name in both folders and uncategorized lists", async () => {
    __resetWorkspaceSpacesForTests();
    const envId = EnvironmentId.make("local");
    const alphaProject: Project = {
      id: ProjectId.make("proj-alpha"),
      environmentId: envId,
      title: "Alpha Notes",
      workspaceRoot: "/work/alpha",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      scripts: [],
    };
    const betaProject: Project = {
      id: ProjectId.make("proj-beta"),
      environmentId: envId,
      title: "Beta Research",
      workspaceRoot: "/work/beta",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      scripts: [],
    };
    const folderThread = makeThreadFixture({
      environmentId: envId,
      projectId: alphaProject.id,
      id: ThreadId.make("chat-in-folder"),
      title: "Weekly brainstorm",
    });
    const uncategorizedThread = makeThreadFixture({
      environmentId: envId,
      projectId: betaProject.id,
      id: ThreadId.make("chat-uncategorized"),
      title: "Quick question",
    });

    const folder = createChatSpaceFolder("Ideas")!;
    assignThreadToChatFolder(scopedThreadKey(scopeThreadRef(envId, folderThread.id)), folder.id);

    using _cleanup = {
      [Symbol.dispose]: () => {
        __resetWorkspaceSpacesForTests();
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    vi.mocked(useProjects).mockReturnValue([alphaProject, betaProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([folderThread, uncategorizedThread]);

    await using screen = await render(
      <SidebarProvider>
        <WorkspaceChatSpaceView activeThreadKey={null} onNewChat={vi.fn()} />
      </SidebarProvider>,
    );

    const folderRow = screen.getByRole("button", { name: /Weekly brainstorm/ });
    await expect.element(folderRow).toBeVisible();
    expect(folderRow.element().querySelector("[data-chat-space-project]")?.textContent).toBe(
      "Alpha Notes",
    );

    const uncategorizedRow = screen.getByRole("button", { name: /Quick question/ });
    await expect.element(uncategorizedRow).toBeVisible();
    expect(uncategorizedRow.element().querySelector("[data-chat-space-project]")?.textContent).toBe(
      "Beta Research",
    );
  });
});
