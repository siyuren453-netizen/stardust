import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { makeThreadFixture } from "../test-fixtures";
import { SplitPaneTabBar } from "./SplitPaneTabBar";

describe("SplitPaneTabBar", () => {
  it("renders a subtle project prefix on tabs and shows full project context in the hover tooltip", async () => {
    const envId = EnvironmentId.make("local");
    const alphaProjectId = ProjectId.make("proj-alpha");
    const betaProjectId = ProjectId.make("proj-beta");
    const alphaThread = makeThreadFixture({
      environmentId: envId,
      projectId: alphaProjectId,
      id: ThreadId.make("thread-alpha"),
      title: "Fix checkout flow",
    }) as EnvironmentThreadShell;
    const betaThread = makeThreadFixture({
      environmentId: envId,
      projectId: betaProjectId,
      id: ThreadId.make("thread-beta"),
      title: "Refactor worker queue",
    }) as EnvironmentThreadShell;

    const threadByKey = new Map<string, EnvironmentThreadShell>([
      [`${envId}:${alphaThread.id}`, alphaThread],
      [`${envId}:${betaThread.id}`, betaThread],
    ]);
    const projectTitleByKey = new Map<string, string>([
      [`${envId}:${alphaProjectId}`, "Storefront"],
      [`${envId}:${betaProjectId}`, "Workers"],
    ]);

    await using screen = await render(
      <SharedTooltipProvider>
        <SplitPaneTabBar
          paneId="primary"
          tabs={[
            { environmentId: envId, threadId: alphaThread.id, title: alphaThread.title },
            { environmentId: envId, threadId: betaThread.id, title: betaThread.title },
            { environmentId: envId, threadId: "draft-1", draftId: "draft-1" },
          ]}
          activeTabIndex={0}
          isActive
          isSplitActive
          isMaximized={false}
          isTopEdge={false}
          canSplit
          reserveTitlebarControlsRight={false}
          reserveSidebarControlLeft={false}
          threadByKey={threadByKey}
          projectTitleByKey={projectTitleByKey}
          onActivateTab={vi.fn()}
          onNewThread={vi.fn()}
          onCloseTab={vi.fn()}
          onCloseOtherTabs={vi.fn()}
          onCloseTabsToRight={vi.fn()}
          onSplitTab={vi.fn()}
          onSplitPane={vi.fn()}
          onToggleMaximize={vi.fn()}
          onClosePane={vi.fn()}
          onStartTabDrag={vi.fn()}
          onStartPaneDrag={vi.fn()}
        />
      </SharedTooltipProvider>,
    );

    const tabs = screen.container.querySelectorAll<HTMLElement>('[data-slot="split-pane-tab"]');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.getAttribute("aria-label")).toBe("Fix checkout flow · Storefront");
    expect(tabs[0]?.querySelector('[data-slot="split-pane-tab-project"]')?.textContent).toBe(
      "Storefront",
    );
    expect(tabs[1]?.getAttribute("aria-label")).toBe("Refactor worker queue · Workers");
    expect(tabs[1]?.querySelector('[data-slot="split-pane-tab-project"]')?.textContent).toBe(
      "Workers",
    );
    expect(tabs[2]?.querySelector('[data-slot="split-pane-tab-project"]')).toBeNull();

    await userEvent.hover(tabs[1]!);
    await expect
      .element(page.getByText("Refactor worker queue · Workers", { exact: true }))
      .toBeVisible();
  });
});
