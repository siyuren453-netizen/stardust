import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

const mockDispatch = vi.fn();
const mockSelectTab = vi.fn();
const mockSelectDetail = vi.fn();
const mockStartNewTask = vi.fn();
const mockOpenSettings = vi.fn();

vi.mock("@react-navigation/native", () => ({
  CommonActions: { navigate: (payload: unknown) => ({ type: "NAV", payload }) },
  useNavigation: () => ({ dispatch: mockDispatch, navigate: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => new Map(),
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
  };
});
vi.mock("react-native", () => ({
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { dismiss: () => {} },
  Platform: { OS: "ios" },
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
  AppText: (props: { children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../../components/ui/NeutralStatusMark", () => ({
  GlimmerBrandStar: () => <span data-testid="brand-star" />,
  NeutralStatusMark: (props: { kind: string }) => <span data-testid={`status-${props.kind}`} />,
}));
vi.mock("../../../custom/useFileTransferBadge", () => ({
  useUnreadFileTransferCount: () => false,
}));
vi.mock("../../../lib/appState", () => ({ useReduceMotionEnabled: () => true }));
vi.mock("../../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-09T13:00:00.000Z"),
}));
vi.mock("../../../state/presentation", () => ({
  environmentPresentations: { valueAtom: {} },
}));
vi.mock("../../../state/entities", () => ({
  useProjects: () => [
    {
      environmentId: EnvironmentId.make("env-1"),
      id: ProjectId.make("proj-1"),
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
  ],
}));
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({
    environments: [
      {
        environmentId: EnvironmentId.make("env-1"),
        label: "Local PC",
        connection: { phase: "connected" },
      },
    ],
  }),
}));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("../../settings/settings-navigation", () => ({
  openSettings: (...args: unknown[]) => mockOpenSettings(...args),
}));
vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ startNewTask: mockStartNewTask }),
}));
vi.mock("./useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => mockSelectDetail,
}));
vi.mock("./useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => mockSelectTab,
}));

import { DrawerMenuButton, WorkspaceDrawerProvider } from "./WorkspaceDrawerContext";
import { WorkspaceSidebarDrawer } from "./WorkspaceSidebarDrawer";

describe("WorkspaceSidebarDrawer", () => {
  it("renders all top nav entries, expands the 2x3 More grid with all 6 required tools, and exposes filters + footer settings", () => {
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

      // Top navigation: Overview (with pending badge "1"), Assistants, More toggle
      const overviewBtn = container.querySelector('[data-testid="drawer-nav-overview"]')!;
      expect(overviewBtn).not.toBeNull();
      expect(overviewBtn.textContent).toContain("1");
      expect(container.querySelector('[data-testid="drawer-nav-assistants"]')).not.toBeNull();

      // Expand More -> exact 2x3 6 destinations
      const moreToggle = container.querySelector('[data-testid="drawer-nav-more-toggle"]')!;
      expect(container.querySelector('[data-testid="drawer-more-entries"]')).toBeNull();
      act(() => {
        (moreToggle as HTMLButtonElement).click();
      });

      const moreIds = [
        "drawer-more-discussionRoom",
        "drawer-more-usage",
        "drawer-more-fileTransfer",
        "drawer-more-scheduledTasks",
        "drawer-more-workflows",
        "drawer-more-systemMetrics",
      ];
      for (const id of moreIds) {
        expect(container.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
      }
      expect(
        container.querySelector('[data-testid="drawer-more-entries"]')?.querySelectorAll("button")
          .length,
      ).toBe(6);

      // Search input, filters, grouping, session row, footer computers + settings
      expect(container.querySelector("input")).not.toBeNull();
      expect(container.querySelector('[data-testid="drawer-settings-button"]')).not.toBeNull();
      expect(container.textContent).toContain("Fix quota bar");
      expect(container.textContent).toContain("stardust");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
