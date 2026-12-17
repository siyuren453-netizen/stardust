import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type IssueListResult,
} from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";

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
  error: null as string | null,
  retry: vi.fn(),
  loadPage: vi.fn(),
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
vi.mock(import("~/state/use-atom-command"), () => ({ useAtomCommand: () => state.loadPage }));
vi.mock(import("~/state/issues"), async (original) => ({
  ...(await original()),
  useIssueList: (() => ({
    answers: state.answers,
    isPending: false,
    error: state.error,
    refresh: state.refresh,
    reload: () => {},
    retry: state.retry,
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
  state.error = null;
  state.retry.mockReset();
  state.loadPage.mockReset();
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

it("shows a failed tracker once even when its project error lands in a different group", async () => {
  setup();
  using _locale = testUiLocale("zh-CN");
  state.search = { who: "all", status: "open" };
  const environmentId = EnvironmentId.make("env-1");
  const detail = "Linear rejected the API key.";
  const tracker = {
    tracker: IssueTrackerKind.make("linear"),
    host: "linear.app",
    projectCount: 1,
    capabilities: null,
    configured: false,
    detail,
  };
  state.answers = [
    [
      environmentId,
      {
        viewers: {},
        trackers: [
          {
            ...tracker,
            tracker: IssueTrackerKind.make("github"),
            host: "github.com",
            configured: true,
            detail: null,
          },
          tracker,
        ],
        errors: [{ projectId: ProjectId.make("web"), projectTitle: "Web", message: detail }],
        entries: [],
        nextCursors: {},
      },
    ],
  ];
  await using screen = await render(<IssuesPage />);
  expect(screen.getByText(detail, { exact: true }).elements()).toHaveLength(0);
  expect(screen.getByText(/Linear 不接受/).elements()).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "打开设置", exact: true }));
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/settings/source-control",
    search: { machine: environmentId },
    hash: "issue-trackers",
  });
  await userEvent.click(screen.getByRole("button", { name: "重试", exact: true }));
  expect(state.refresh).toHaveBeenCalledOnce();
});

it("offers project settings when no project has an issue source", async () => {
  setup();
  state.search = { who: "all", status: "open" };
  await using screen = await render(<IssuesPage />);
  await userEvent.click(screen.getByRole("button", { name: "Project settings" }));
  expect(state.navigate).toHaveBeenCalledWith(
    expect.objectContaining({ to: "/settings/projects" }),
  );
});

it("retries a failed read even if another environment returned no sources", async () => {
  setup();
  state.search = { who: "all", status: "open" };
  state.error =
    "Issue operation listProjects failed: The project's issue tracker binding could not be read.";
  state.answers = [
    [
      EnvironmentId.make("other"),
      {
        viewers: {},
        trackers: [],
        errors: [],
        entries: [],
        nextCursors: {},
      },
    ],
  ];
  await using screen = await render(<IssuesPage />);
  expect(screen.getByText(state.error).elements()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Project settings" }).elements()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "Retry", exact: true }));
  expect(state.retry).toHaveBeenCalledOnce();
});

it("only marks the failed source for retry when loading more", async () => {
  setup();
  state.search = { who: "all", status: "open" };
  state.answers = [
    [
      EnvironmentId.make("env-1"),
      {
        viewers: {},
        trackers: ["github", "gitlab"].map((kind) => ({
          tracker: IssueTrackerKind.make(kind),
          host: kind + ".com",
          projectCount: 1,
          capabilities: null,
          configured: true,
          detail: null,
        })),
        errors: [],
        entries: [],
        nextCursors: { "github.com org/web": "abc", "gitlab.com org/api": "2" },
      },
    ],
  ];
  state.loadPage.mockResolvedValue(AsyncResult.failure(Cause.fail(new Error("Failed to fetch"))));
  await using screen = await render(<IssuesPage />);
  await userEvent.click(screen.getByRole("button", { name: "Load more" }).first());
  expect(screen.getByRole("button", { name: "Retry", exact: true }).elements()).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Load more" }).elements()).toHaveLength(1);
  expect(screen.getByText("Failed to fetch").elements()).toHaveLength(0);
  state.loadPage.mockResolvedValue(
    AsyncResult.success({
      viewers: {},
      trackers: [],
      errors: [],
      entries: [],
      nextCursors: {},
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Retry", exact: true }));
  expect(state.loadPage.mock.calls[1]?.[0].input.cursors).toEqual({ "github.com org/web": "abc" });
  expect(screen.getByRole("button", { name: "Retry", exact: true }).elements()).toHaveLength(0);
});

it("distinguishes connection permissions from a tracker account and keeps unknown errors", async () => {
  setup();
  using _locale = testUiLocale("zh-CN");
  state.search = { who: "all", status: "open" };
  state.error = "The authenticated token is missing required scope: orchestration:read.";
  await using screen = await render(<IssuesPage />);
  await expect.element(screen.getByText(/没有读取议题的权限/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "打开设置", exact: true }));
  expect(state.navigate).toHaveBeenCalledWith({ to: "/settings/connections" });
  state.error = "Unexpected custom tracker error";
  await screen.rerender(<IssuesPage />);
  await expect.element(screen.getByText(state.error)).toBeVisible();
  expect(screen.getByRole("button", { name: "打开设置" }).elements()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "重试", exact: true }));
  expect(state.retry).toHaveBeenCalledOnce();
});
