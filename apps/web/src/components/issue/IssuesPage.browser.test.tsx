import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type IssueListResult,
} from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";

const selectedIssue = {
  who: "all",
  status: "open",
  selectedEnvironmentId: "env-1",
  selectedProjectId: "project-1",
  tracker: "github",
  scope: "owner/repo",
  key: "7",
} as const;
const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  search: {} as Partial<typeof selectedIssue>,
  answers: [] as ReadonlyArray<readonly [EnvironmentId, IssueListResult]>,
  refresh: vi.fn(),
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => state.navigate) as never,
  useSearch: (() => state.search) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await original()),
    primaryServerKeybindingsAtom: Atom.make(DEFAULT_RESOLVED_KEYBINDINGS) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: "env-1",
        label: "Local",
        serverConfig: { environment: { capabilities: { issues: true } } },
      },
    ],
  })) as never,
  useIssuesSupported: () => true,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
}));
vi.mock(import("~/state/issues"), async (original) => ({
  ...(await original()),
  useIssueList: (() => ({
    answers: state.answers,
    isPending: false,
    error: null,
    refresh: state.refresh,
    reload: () => {},
    retry: () => {},
  })) as never,
}));

import {
  ISSUES_PANEL_REF,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { IssuesPage } from "./IssuesPage";

function setup() {
  state.navigate.mockReset();
  state.search = selectedIssue;
  state.answers = [];
  state.refresh.mockReset();
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
}

const panelSurfaces = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF).surfaces;

describe("IssuesPage shortcuts", () => {
  it("closes the active issue tab on the right panel close shortcut", async () => {
    setup();
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using _screen = await render(<IssuesPage />);
    expect(panelSurfaces()).toHaveLength(1);

    await act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });

    expect(panelSurfaces()).toEqual([]);
    expect(state.navigate).toHaveBeenCalledOnce();
    expect(state.navigate).toHaveBeenCalledWith({ search: { who: "all", status: "open" } });
  });
});

it("shows one sign-in prompt for GitHub and recovers after retrying the list", async () => {
  setup();
  state.search = { who: "all", status: "open" };
  const environmentId = EnvironmentId.make("env-1");
  const projectId = ProjectId.make("project-1");
  const detail = "GitHub authentication is unavailable. Sign in and retry.";
  const tracker = {
    tracker: IssueTrackerKind.make("github"),
    host: "github.com",
    projectCount: 1,
    capabilities: null,
    configured: false,
    detail,
  } as const;
  const answer: IssueListResult = {
    viewers: {},
    trackers: [tracker],
    errors: [{ projectId, projectTitle: "Project", message: detail }],
    entries: [],
    nextCursors: {},
  };
  state.answers = [[environmentId, answer]];
  state.refresh.mockImplementation(() => {
    state.answers = [
      [
        environmentId,
        {
          ...answer,
          trackers: [{ ...tracker, configured: true, detail: null }],
          errors: [],
          entries: [
            {
              projectId,
              projectTitle: "Project",
              tracker: tracker.tracker,
              host: "github.com",
              scope: "owner/repo",
              key: "7",
              displayKey: "#7",
              title: "Fix the example",
              url: "https://github.com/owner/repo/issues/7",
              author: null,
              state: { category: "open", name: "Open" },
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
              closedAt: null,
              assignees: [],
              labels: [],
              commentCount: 0,
            },
          ],
        },
      ],
    ];
  });
  await using screen = await render(<IssuesPage />);
  const prompt = screen.getByText("Sign in to GitHub in settings, then retry to load issues.");
  await expect.element(prompt).toBeVisible();
  expect(prompt.elements()).toHaveLength(1);
  expect(screen.getByText(detail).elements()).toHaveLength(0);

  await userEvent.click(screen.getByRole("button", { name: "Open settings", exact: true }));
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/settings/source-control",
    search: { machine: environmentId },
    hash: "source-control-host-github",
  });

  await userEvent.click(screen.getByRole("button", { name: "Retry", exact: true }));
  expect(state.refresh).toHaveBeenCalledOnce();
  await screen.rerender(<IssuesPage />);
  await expect.element(screen.getByRole("button", { name: /Fix the example/ })).toBeVisible();
  await expect.element(prompt).not.toBeInTheDocument();
});
