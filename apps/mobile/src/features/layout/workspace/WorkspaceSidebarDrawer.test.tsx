import * as DateTime from "effect/DateTime";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

const mockDispatch = vi.fn();
const mockNavigate = vi.fn();
const mockSelectTab = vi.fn();
const mockSelectDetail = vi.fn();
const mockStartNewTask = vi.fn();
const mockOpenSettings = vi.fn();
import {
  publishMailButlerUnread,
  useMailButlerUnreadCount,
} from "../../../custom/useMailButlerBadge";
const mailBadge = vi.hoisted(() => ({
  pinned: false,
  active: false,
  get: vi.fn(),
  prepared: { httpBaseUrl: "http://mail.test" },
}));

vi.mock("@react-navigation/native", () => ({
  CommonActions: { navigate: (payload: unknown) => ({ type: "NAV", payload }) },
  StackActions: { push: (name: string) => ({ type: "PUSH", payload: { name } }) },
  useRoute: () => ({ key: "tool" }),
  useNavigationState: (selector: (state: object) => unknown) =>
    selector({
      routes: [
        { key: "session", name: "Thread", params: { environmentId: "env-2" } },
        { key: "tool", name: "FileTransfer" },
      ],
    }),
  useNavigation: () => ({ dispatch: mockDispatch, navigate: mockNavigate }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => new Map(),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: <T,>(props: {
    readonly data: readonly T[];
    readonly ListHeaderComponent?: ReactNode;
    readonly ListEmptyComponent?: ReactNode;
    readonly keyExtractor?: (item: T, index: number) => string;
    readonly renderItem: (input: { item: T; index: number }) => ReactNode;
  }) => (
    <div>
      {props.ListHeaderComponent}
      {props.data.length === 0
        ? props.ListEmptyComponent
        : props.data.map((item, index) => (
            <div key={props.keyExtractor?.(item, index) ?? String(index)}>
              {props.renderItem({ item, index })}
            </div>
          ))}
    </div>
  ),
}));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => <svg>{props.children}</svg>,
  Path: () => <path />,
  Circle: () => <circle />,
  Rect: () => <rect />,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 20, left: 0, right: 0 }),
}));
const panProbe = vi.hoisted(() => ({
  translation: { value: 0 },
  update: (_event: { translationX: number }) => {},
  finish: (_event: { translationX: number; velocityX: number }, _success: boolean) => {},
  activation: 0,
}));
vi.mock("react-native-gesture-handler", () => {
  const pan = () => {
    const chain = {
      activeOffsetX: (offset: number) => {
        panProbe.activation = offset;
        return chain;
      },
      failOffsetX: () => chain,
      failOffsetY: () => chain,
      onUpdate: (update: typeof panProbe.update) => {
        panProbe.update = update;
        return chain;
      },
      onFinalize: (finish: typeof panProbe.finish) => {
        panProbe.finish = finish;
        return chain;
      },
    };
    return chain;
  };
  return {
    Gesture: { Pan: pan },
    GestureDetector: (props: { children?: ReactNode }) => <>{props.children}</>,
  };
});
vi.mock("react-native-reanimated", () => {
  const chain = () => ({ duration: () => ({ easing: () => ({}) }) });
  return {
    default: {
      View: (props: { testID?: string; children?: ReactNode; style?: unknown }) => (
        <div data-testid={props.testID}>{props.children}</div>
      ),
    },
    Easing: { bezier: () => () => 0, out: () => () => 0, cubic: () => 0 },
    FadeIn: { duration: () => ({}) },
    FadeOut: { duration: () => ({}) },
    SlideInLeft: chain(),
    SlideOutLeft: chain(),
    runOnJS: (fn: unknown) => fn,
    useAnimatedStyle: () => ({}),
    useSharedValue: () => panProbe.translation,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});
vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { dismiss: () => {} },
  Platform: { OS: "android" },
  Pressable: (props: {
    testID?: string;
    accessibilityLabel?: string;
    onPress?: () => void;
    children?: ReactNode;
  }) => (
    <button
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  ScrollView: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  StyleSheet: { absoluteFill: {}, hairlineWidth: 1 },
  TextInput: (props: {
    placeholder?: string;
    value?: string;
    onChangeText?: (v: string) => void;
  }) => (
    <input
      placeholder={props.placeholder}
      value={props.value}
      onChange={(e) => props.onChangeText?.(e.target.value)}
    />
  ),
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  View: (props: { testID?: string; children?: ReactNode }) => (
    <div data-testid={props.testID}>{props.children}</div>
  ),
}));
vi.mock("../../../components/ProviderIcon", () => ({
  ProviderIcon: () => <span data-testid="provider-icon" />,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => <span data-testid={`sym-${props.name}`} />,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: (props: { testID?: string; children?: ReactNode }) => (
    <span data-testid={props.testID}>{props.children}</span>
  ),
}));
vi.mock("../../../components/ui/NeutralStatusMark", () => ({
  GlimmerBrandStar: () => <span data-testid="brand-star" />,
  NeutralStatusMark: (props: { kind: string }) => <span data-testid={`status-${props.kind}`} />,
}));
vi.mock("../../../custom/useFileTransferBadge", () => ({
  useUnreadFileTransferCount: () => false,
}));
vi.mock("../../../state/session", async () => {
  const Option = await import("effect/Option");
  return {
    usePreparedConnection: (host: string | null) =>
      host ? Option.some(mailBadge.prepared) : Option.none(),
  };
});
vi.mock("../../../custom/customApiClient", () => ({
  resolveMobileCustomApiConnection: (v: unknown) => v,
}));
vi.mock("../../../custom/mailButlerClient", () => ({ getMailButlerStatus: mailBadge.get }));

vi.mock("../../../lib/appState", () => ({
  useReduceMotionEnabled: () => true,
  useAppActive: () => mailBadge.active,
}));
vi.mock("../../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-09T13:00:00.000Z"),
}));
vi.mock("../../../state/presentation", () => ({
  environmentPresentations: { valueAtom: {} },
}));
const mockEnvironmentsRef: {
  current: Array<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly relayManaged?: boolean;
    readonly connection: { readonly phase: string };
    readonly serverConfig?: { readonly settings: Partial<ConnectedFeatures> };
  }>;
} = {
  current: [
    {
      environmentId: EnvironmentId.make("env-1"),
      label: "Local PC",
      relayManaged: false,
      connection: { phase: "connected" },
    },
  ],
};

const mockExtraThreadsRef: {
  current: Array<Record<string, unknown>>;
} = {
  current: [],
};

vi.mock("../../../state/entities", () => ({
  useProjects: () => [
    {
      environmentId: EnvironmentId.make("env-1"),
      id: ProjectId.make("proj-1"),
      title: "stardust",
    },
    {
      environmentId: EnvironmentId.make("env-2"),
      id: ProjectId.make("proj-2"),
      title: "stardust",
    },
  ],
  useThreadShells: () => [
    {
      environmentId: EnvironmentId.make("env-1"),
      id: ThreadId.make("t-1"),
      projectId: ProjectId.make("proj-1"),
      title: "Fix quota bar",
      modelSelection: { instanceId: "claudeAgent", model: "claude-opus-4-6" },
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T12:00:00.000Z",
      archivedAt: null,
      deletedAt: null,
      hasPendingApprovals: true,
      hasPendingUserInput: false,
      pendingBackgroundTasks: [],
      runtime: { status: "running", providerName: "claudeAgent", lastError: null },
      source: { lineage: { parentThreadId: null, relationshipToParent: null } },
    },
    ...mockExtraThreadsRef.current,
  ],
}));
vi.mock("../../archive/useArchivedThreadSnapshots", () => ({
  useArchivedThreadSnapshots: () => ({
    snapshots: [
      {
        environmentId: EnvironmentId.make("env-1"),
        snapshot: {
          projects: [
            {
              id: ProjectId.make("proj-1"),
              title: "stardust",
            },
          ],
          threads: [
            {
              id: ThreadId.make("t-archived"),
              projectId: ProjectId.make("proj-1"),
              title: "Legacy tabs archive",
              providerInstanceId: "codex",
              modelSelection: { instanceId: "codex", model: "gpt-5.4" },
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              activeProviderThreadId: null,
              latestRunId: null,
              activeRunId: null,
              status: "idle",
              createdAt: DateTime.makeUnsafe("2026-12-08T10:00:00.000Z"),
              updatedAt: DateTime.makeUnsafe("2026-12-08T12:00:00.000Z"),
              archivedAt: DateTime.makeUnsafe("2026-12-08T12:00:00.000Z"),
              latestUserMessageAt: null,
              latestVisibleMessage: null,
              pendingRuntimeRequest: null,
              itemCount: 0,
              visibleItemCount: 0,
              settledOverride: null,
              settledAt: null,
              unsettledAt: null,
              snoozedUntil: null,
              snoozedAt: null,
              pinnedAt: null,
              pinOrderKey: null,
              lastVisitedAt: null,
              deletedAt: null,
              pendingApprovalCount: 0,
              pendingUserInputCount: 0,
              pendingRequestCreatedAt: null,
              hasActionableProposedPlan: false,
              pendingBackgroundTasks: [],
              forkedFrom: null,
              lineage: {
                parentThreadId: null,
                relationshipToParent: null,
                rootThreadId: ThreadId.make("t-archived"),
              },
            },
          ],
        },
      },
    ],
    loading: false,
    error: null,
  }),
}));
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({
    environments: mockEnvironmentsRef.current,
  }),
}));
vi.mock("./WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));
vi.mock("./navigation-tabs", async () => {
  const { NAVIGATION_TAB_LABELS } = await import("./navigation-tab-order");
  return {
    WORKSPACE_TAB_LABELS: NAVIGATION_TAB_LABELS,
    useEnabledNavigationTabs: () => ["mail"],
    usePrimaryWorkspaceTabs: () => [
      "fileTransfer",
      "usage",
      "aiGuard",
      ...(mailBadge.pinned ? ["mail"] : []),
    ],
  };
});
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("../../settings/settings-navigation", () => ({
  openSettings: (...args: unknown[]) => mockOpenSettings(...args),
}));
vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: false },
    togglePrimarySidebar: vi.fn(),
    startNewTask: mockStartNewTask,
  }),
  useWorkspacePaneState: () => ({ sidebarToggleable: false }),
}));
vi.mock("./useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => mockSelectDetail,
}));
vi.mock("./useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => mockSelectTab,
}));

vi.mock("./WorkspacePageBar", () => ({ WorkspacePageBar: () => null }));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./useWorkspaceScrollInsets", () => ({ useWorkspaceScrollInsets: () => ({}) }));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
import type { ConnectedFeatures } from "./optional-features";
import { WorkspaceThreadSidebar } from "./WorkspaceThreadSidebar";
import { ToolHost } from "./ToolHost";
import { DrawerMenuButton, WorkspaceDrawerProvider } from "./WorkspaceDrawerContext";
import { WorkspaceSidebarContent, WorkspaceSidebarDrawer } from "./WorkspaceSidebarDrawer";

const navigationRule =
  "Core entries must not move into More or Me. Optional entries must follow their switches.";

function expectPrimaryNavigation(container: HTMLElement) {
  expect(
    Array.from(container.querySelectorAll('[data-testid^="drawer-nav-"]'), (row) =>
      row.getAttribute("data-testid"),
    ),
    navigationRule,
  ).toEqual([
    "drawer-nav-overview",
    "drawer-nav-assistants",
    "drawer-nav-fileTransfer",
    "drawer-nav-mail",
    "drawer-nav-usage",
    "drawer-nav-aiGuard",
    "drawer-nav-more-toggle",
  ]);
}

describe("WorkspaceSidebarDrawer", () => {
  it.each([false, true])("shows unread mail and routes to it when pinned is %s", (pinned) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    publishMailButlerUnread(EnvironmentId.make("env-1"), 3);
    mailBadge.pinned = pinned;
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      act(() => root.render(<WorkspaceSidebarContent mode="pinned" />));
      const mail = container.querySelector<HTMLButtonElement>('[data-testid="drawer-nav-mail"]')!;
      expect(mail.textContent).toBe("Mail3");
      expect(mail.getAttribute("aria-label")).toBe("Mail, 3 unread");
      act(() => mail.click());
      if (pinned) expect(mockSelectTab).toHaveBeenLastCalledWith("mail");
      else
        expect(mockDispatch).toHaveBeenLastCalledWith({ type: "PUSH", payload: { name: "Mail" } });
    } finally {
      act(() => root.unmount());
      publishMailButlerUnread(EnvironmentId.make("env-1"), 0);
      mailBadge.pinned = false;
      vi.unstubAllGlobals();
    }
  });

  it("keeps primary navigation visible in the drawer and pinned sidebar and supports archived sessions", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <WorkspaceDrawerProvider>
            <DrawerMenuButton />
            <WorkspaceSidebarDrawer activePathname="/" />
          </WorkspaceDrawerProvider>,
        );
      });

      const trigger = container.querySelector('[data-testid="workspace-drawer-trigger"]')!;
      act(() => {
        (trigger as HTMLButtonElement).click();
      });

      expect(panProbe.activation).toBeLessThan(0);
      panProbe.update({ translationX: -180 });
      expect(panProbe.translation.value).toBe(-180);
      panProbe.finish({ translationX: -180, velocityX: -700 }, false);
      expect(panProbe.translation.value).toBe(0);

      expectPrimaryNavigation(container);
      const threadsBtn = container.querySelector('[data-testid="drawer-nav-overview"]')!;
      expect(threadsBtn).not.toBeNull();
      expect(threadsBtn.textContent).toContain("Threads");
      expect(threadsBtn.textContent).not.toContain("Overview");
      expect(threadsBtn.textContent).toContain("1");
      expect(threadsBtn.getAttribute("aria-label")).toBe("Threads, 1 waiting for approval");
      expect(container.querySelector('[data-testid="drawer-nav-assistants"]')).not.toBeNull();

      const moreToggle = container.querySelector('[data-testid="drawer-nav-more-toggle"]')!;
      expect(container.querySelector('[data-testid="drawer-more-entries"]')).toBeNull();
      act(() => {
        (moreToggle as HTMLButtonElement).click();
      });

      const moreIds = ["drawer-more-discussionRoom", "drawer-more-systemMetrics"];
      for (const id of moreIds) {
        const el = container.querySelector(`[data-testid="${id}"]`);
        expect(el).not.toBeNull();
        expect(el?.getAttribute("aria-label")).toBeTruthy();
      }
      expect(
        container.querySelector('[data-testid="drawer-more-entries"]')?.querySelectorAll("button")
          .length,
      ).toBe(moreIds.length);

      // Switch filter to Archived -> displays archived sessions
      const archivedBtn = container.querySelector('[data-testid="drawer-filter-archived"]')!;
      expect(archivedBtn).not.toBeNull();
      act(() => {
        (archivedBtn as HTMLButtonElement).click();
      });
      expect(container.textContent).toContain("Legacy tabs archive");

      // Search input, footer settings
      expect(container.querySelector("input")).not.toBeNull();
      expect(container.querySelector('[data-testid="drawer-settings-button"]')).not.toBeNull();

      // Single computer connected -> no machine tags shown
      expect(container.querySelector('[data-testid^="drawer-group-machine-"]')).toBeNull();
      expect(container.querySelector('[data-testid^="drawer-thread-machine-"]')).toBeNull();

      // Pinned tablet/landscape mode shares the exact same unified navigation
      act(() => {
        root.render(
          <WorkspaceDrawerProvider>
            <WorkspaceThreadSidebar />
          </WorkspaceDrawerProvider>,
        );
      });
      expectPrimaryNavigation(container);
      expect(container.querySelector('[data-testid="drawer-nav-assistants"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="drawer-nav-more-toggle"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="drawer-settings-button"]')).not.toBeNull();

      act(() =>
        container.querySelector<HTMLButtonElement>('[data-testid="drawer-group-time"]')!.click(),
      );
      expect(
        container.querySelector('[data-testid="drawer-thread-project-env-1:t-1"]')?.textContent,
      ).toBe("stardust");

      for (const tab of ["fileTransfer", "usage", "aiGuard"]) {
        act(() =>
          (
            container.querySelector(`[data-testid="drawer-nav-${tab}"]`) as HTMLButtonElement
          ).click(),
        );
        expect(mockSelectTab).toHaveBeenLastCalledWith(tab);
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it.each(["drawer", "pinned"] as const)("only shows enabled destinations in %s More", (mode) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const original = mockEnvironmentsRef.current;
    const container = document.createElement("div");
    const root = createRoot(container);
    const show = (settings: Partial<ConnectedFeatures>) => {
      mockEnvironmentsRef.current = [
        ...original,
        { ...original[0]!, environmentId: EnvironmentId.make("env-2"), serverConfig: { settings } },
      ];
      act(() =>
        root.render(
          <WorkspaceDrawerProvider>
            <WorkspaceSidebarContent mode={mode} />
          </WorkspaceDrawerProvider>,
        ),
      );
    };
    const entries = () =>
      Array.from(container.querySelectorAll('[data-testid="drawer-more-entries"] button'), (el) =>
        el.getAttribute("data-testid"),
      );
    const always = ["drawer-more-discussionRoom", "drawer-more-systemMetrics"];
    try {
      show({});
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[data-testid="drawer-nav-more-toggle"]')!
          .click(),
      );
      expect(entries(), navigationRule).toEqual(always);
      for (const entry of ["scheduledTasks", "workflows", "pullRequests", "issues"] as const) {
        show({ [`${entry}Enabled`]: true });
        expectPrimaryNavigation(container);
        expect(entries(), navigationRule).toEqual([...always, `drawer-more-${entry}`]);
        act(() =>
          container
            .querySelector<HTMLButtonElement>(`[data-testid="drawer-more-${entry}"]`)!
            .click(),
        );
        if (entry === "workflows") expect(mockNavigate).toHaveBeenLastCalledWith("Workflows");
        else if (entry === "scheduledTasks")
          expect(mockOpenSettings).toHaveBeenLastCalledWith(
            expect.anything(),
            "SettingsScheduledTasks",
          );
        else expect(mockSelectTab).toHaveBeenLastCalledWith(entry);
      }
      show({});
      expect(entries(), navigationRule).toEqual(always);
    } finally {
      act(() => root.unmount());
      mockEnvironmentsRef.current = original;
      vi.unstubAllGlobals();
    }
  });

  it.each(["drawer", "pinned"] as const)(
    "shows project and machine once in %s time groups, including offline sessions",
    (mode) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      mockEnvironmentsRef.current = [
        {
          environmentId: EnvironmentId.make("env-1"),
          label: "Local PC",
          relayManaged: false,
          connection: { phase: "connected" },
        },
        {
          environmentId: EnvironmentId.make("env-2"),
          label: "rensiyu的Mac Mini",
          relayManaged: true,
          connection: { phase: "offline" },
        },
      ];
      mockExtraThreadsRef.current = [
        {
          environmentId: EnvironmentId.make("env-2"),
          id: ThreadId.make("t-remote"),
          projectId: ProjectId.make("proj-2"),
          title: "Build iOS screenshots",
          modelSelection: { instanceId: "codex", model: "gpt-5.4" },
          createdAt: "2026-12-09T10:30:00.000Z",
          updatedAt: "2026-12-09T12:15:00.000Z",
          archivedAt: null,
          deletedAt: null,
          hasPendingApprovals: false,
          hasPendingUserInput: false,
          pendingBackgroundTasks: [],
          runtime: { status: "completed", providerName: "codex", lastError: null },
          source: { lineage: { parentThreadId: null, relationshipToParent: null } },
        },
      ];
      const container = document.createElement("div");
      const root = createRoot(container);
      try {
        act(() => {
          root.render(
            <WorkspaceDrawerProvider>
              <WorkspaceSidebarContent mode={mode} />
            </WorkspaceDrawerProvider>,
          );
        });
        const groupTag = container.querySelector(
          '[data-testid="drawer-group-machine-project:env-1:proj-1"]',
        );
        expect(groupTag?.textContent).toBe("Local PC");
        expect(
          container.querySelector('[data-testid="drawer-group-machine-project:env-2:proj-2"]')
            ?.textContent,
        ).toBe("rensiyu的Mac Mini");
        expect(
          container.querySelector('[data-testid="drawer-thread-machine-env-1:t-1"]')?.textContent,
        ).toBe("Local PC");
        const remoteTag = container.querySelector(
          '[data-testid="drawer-thread-machine-env-2:t-remote"]',
        );
        expect(remoteTag?.textContent).toBe("rensiyu的Mac Mini");
        act(() =>
          container.querySelector<HTMLButtonElement>('[data-testid="drawer-group-time"]')!.click(),
        );
        expect(
          container.querySelector('[data-testid="drawer-thread-project-env-1:t-1"]')?.textContent,
        ).toBe("stardust · Local PC");
        expect(
          container.querySelector('[data-testid="drawer-thread-project-env-2:t-remote"]')
            ?.textContent,
        ).toBe("stardust · rensiyu的Mac Mini");
        expect(container.querySelector('[data-testid^="drawer-thread-machine-"]')).toBeNull();
        act(() =>
          container
            .querySelector<HTMLButtonElement>('[data-testid="drawer-group-project"]')!
            .click(),
        );
        expect(container.querySelector('[data-testid^="drawer-thread-project-"]')).toBeNull();
      } finally {
        mockEnvironmentsRef.current = [
          {
            environmentId: EnvironmentId.make("env-1"),
            label: "Local PC",
            relayManaged: false,
            connection: { phase: "connected" },
          },
        ];
        mockExtraThreadsRef.current = [];
        act(() => root.unmount());
        vi.unstubAllGlobals();
      }
    },
  );
});

it("follows the route or calling thread without redirecting an unavailable host", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const original = mockEnvironmentsRef.current;
  const local = original[0]!;
  const remote = { ...local, environmentId: EnvironmentId.make("env-2"), label: "Remote PC" };
  mockEnvironmentsRef.current = [local, remote];
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (requested?: string) =>
    act(() =>
      root.render(
        <ToolHost title="Tool" requested={requested}>
          {(host) => <span>{host.environmentId}</span>}
        </ToolHost>,
      ),
    );
  try {
    show();
    expect(container.textContent).toBe("env-2");
    mockEnvironmentsRef.current = [remote, { ...local, label: "Mac mini" }];
    show();
    expect(container.textContent).toBe("env-1");
    show("env-2");
    expect(container.textContent).toBe("env-2");
    show("env-1");
    expect(container.textContent).toBe("env-1");
    mockEnvironmentsRef.current = [local, { ...remote, connection: { phase: "offline" } }];
    show("env-2");
    expect(container.textContent).toContain("Remote PC offline");
    act(() => container.querySelectorAll("button").item(2).click());
    expect(mockNavigate).toHaveBeenCalledWith("Connections");
    mockEnvironmentsRef.current = [];
    show();
    act(() => container.querySelector("button")!.click());
    expect(mockNavigate).toHaveBeenCalledWith("ConnectionsNew");
    mockEnvironmentsRef.current = [local];
    show("env-2");
    expect(container.textContent).toContain("Select a connected environment.");
    act(() => container.querySelector("button")!.click());
    expect(container.textContent).toBe("env-1");
  } finally {
    act(() => root.unmount());
    mockEnvironmentsRef.current = original;
    vi.unstubAllGlobals();
  }
});

function Badge({ enabled }: { enabled: boolean }) {
  return <span>{useMailButlerUnreadCount(enabled)}</span>;
}

it("按主机共享前台轮询，失败保留计数，停用或退后台中止，旧响应不覆盖用户操作", async () => {
  const original = mockEnvironmentsRef.current;
  mailBadge.active = true;
  mockEnvironmentsRef.current = [{ ...original[0]!, environmentId: EnvironmentId.make("mac") }];
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (enabled: boolean) =>
    act(async () =>
      root.render(
        <>
          <Badge enabled={enabled} />
          <Badge enabled={enabled} />
        </>,
      ),
    );
  const tick = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
  const pending = Promise.withResolvers<{ installed: boolean; totalUnread: number }>();
  mailBadge.get
    .mockResolvedValueOnce({ installed: true, totalUnread: 7 })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ installed: true, totalUnread: 3 })
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ installed: true, totalUnread: 5 });
  try {
    await render(false);
    expect(mailBadge.get).not.toHaveBeenCalled();
    await render(true);
    expect(mailBadge.get).toHaveBeenCalledOnce();
    expect(container.textContent).toBe("77");
    await tick();
    expect(container.textContent).toBe("77");
    await tick();
    expect(container.textContent).toBe("33");
    await tick();
    await act(async () => {
      publishMailButlerUnread(EnvironmentId.make("mac"), 1);
      pending.resolve({ installed: true, totalUnread: 9 });
    });
    expect(container.textContent).toBe("11");
    mailBadge.active = false;
    await render(true);
    expect(mailBadge.get.mock.lastCall![1].aborted).toBe(true);
    await tick();
    expect(mailBadge.get).toHaveBeenCalledTimes(4);
    mockEnvironmentsRef.current = [{ ...original[0]!, environmentId: EnvironmentId.make("other") }];
    await render(true);
    expect(container.textContent).toBe("00");
    mailBadge.active = true;
    await render(true);
    expect(container.textContent).toBe("55");
    act(() => publishMailButlerUnread(EnvironmentId.make("mac"), 8));
    expect(container.textContent).toBe("55");
    await render(false);
    expect(container.textContent).toBe("00");
    expect(mailBadge.get.mock.lastCall![1].aborted).toBe(true);
    await tick();
    expect(mailBadge.get).toHaveBeenCalledTimes(5);
  } finally {
    act(() => root.unmount());
    mockEnvironmentsRef.current = original;
    mailBadge.active = false;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
