import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const {
  Children,
  useEnvironments,
  useThreadShells,
  useAtomValue,
  platform,
  navigate,
  headerAction,
} = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useEnvironments: vi.fn(),
  useThreadShells: vi.fn(),
  useAtomValue: vi.fn(),
  platform: { OS: "ios" },
  navigate: vi.fn(),
  headerAction: { onPress: undefined as (() => void) | undefined },
}));

vi.mock("expo-haptics", () => ({}));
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
vi.mock("react-native", () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
  Pressable: ({
    accessibilityHint,
    children,
    testID,
  }: {
    accessibilityHint?: string;
    children?: ReactNode;
    testID?: string;
  }) => (
    <button aria-description={accessibilityHint} data-testid={testID}>
      {children}
    </button>
  ),
  Platform: platform,
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("react-native-svg", () => ({ default: Children, Path: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate }) }));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  resolveAgentProductName: () => "Codex",
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/IconButton", () => ({
  IconButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress(): void;
  }) => {
    headerAction.onPress = onPress;
    return <button aria-label={accessibilityLabel} />;
  },
}));
vi.mock("../../custom/useFileTransferBadge", () => ({ useFileTransferBadge: () => true }));
vi.mock("../../custom/fileTransferManager", () => ({
  useFileTransferManagerSnapshot: () => ({ activeTask: null }),
}));
vi.mock("../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("../../components/ui/GlimmerPixelFox", () => ({ GlimmerPixelFox: () => null }));
vi.mock("../../components/ui/NeutralStatusMark", () => ({
  GlimmerBrandStar: () => null,
  NeutralStatusMark: () => null,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../custom/codexQuotaPool", () => ({
  isChineseLocale: () => false,
  useCodexQuotaPoolText: () => (text: string) => text,
}));
vi.mock("../../custom/ThreadQuotaBar", () => ({ SubscriptionQuotaTrackList: () => null }));
vi.mock("../../custom/threadQuota", () => ({ buildThreadQuotaOverview: () => null }));
vi.mock("../../custom/quotaPaceModel", () => ({
  buildQuotaPaceSummary: () => ({ soonestResetMs: null }),
  formatNaturalRelativeTime: () => "",
  formatQuotaResetPhrase: () => null,
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../lib/useTabScreenActive", () => ({ useTabScreenActive: () => true }));
vi.mock("../../state/entities", () => ({ useProjects: () => [], useThreadShells }));
vi.mock("../../state/environments", () => ({ useEnvironments }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: "providers" },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { pendingRequestsAtom: () => "requests" },
  threadEnvironment: {},
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../connection/useRetryEnvironment", () => ({ useRetryEnvironment: () => vi.fn() }));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ startNewTask: vi.fn() }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceDrawerContext", () => ({ DrawerMenuButton: () => null }));
vi.mock("../layout/workspace/WorkspacePageBar", () => ({ WorkspacePageBar: () => null }));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({ useWorkspaceTabs: () => null }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", statusFoxEnabled: false }),
}));

import { OverviewScreen } from "./OverviewScreen";

function setup() {
  useThreadShells.mockReturnValue([]);
  useEnvironments.mockReturnValue({ environments: [], isReady: true });
  useAtomValue.mockImplementation((atom) => (atom === "providers" ? new Map() : null));
}

it.each([
  { label: "unloaded details", requests: null },
  {
    label: "a warning",
    requests: { approvals: [{ detail: "git push", responseCapability: "live", pushHooks: true }] },
  },
  {
    label: "a long command",
    requests: { approvals: [{ detail: "x".repeat(10_000), responseCapability: "live" }] },
  },
])("offers only an action to open the session for an approval with $label", ({ requests }) => {
  setup();
  useAtomValue.mockImplementation((atom) => (atom === "providers" ? new Map() : requests));
  useThreadShells.mockReturnValue([
    {
      environmentId: EnvironmentId.make("computer"),
      id: ThreadId.make("waiting"),
      projectId: ProjectId.make("project"),
      title: "Pending task",
      updatedAt: "2026-01-01T00:00:00.000Z",
      pendingBackgroundTasks: [],
      hasPendingApprovals: true,
    } satisfies Partial<EnvironmentThreadShell>,
  ]);

  const markup = renderToStaticMarkup(<OverviewScreen />);
  expect(markup).toContain('data-testid="overview-approval-review">Open to review</button>');
  expect(markup).not.toMatch(/overview-approve-(decline|session|once)/);
});

it("opens File Transfer directly from the Android phone header", () => {
  setup();
  navigate.mockClear();
  platform.OS = "android";
  try {
    const markup = renderToStaticMarkup(<OverviewScreen />);
    expect(markup).toContain('aria-label="File Transfer, new items"');
    headerAction.onPress?.();
    expect(navigate).toHaveBeenCalledExactlyOnceWith("FileTransfer");
  } finally {
    platform.OS = "ios";
    headerAction.onPress = undefined;
  }
});

it("shows phone-local separately and reports offline only for paired computers", () => {
  setup();
  const phone = {
    environmentId: EnvironmentId.make("phone-local"),
    connection: { phase: "connected" },
  };
  useEnvironments.mockReturnValue({ environments: [phone], isReady: true });
  const phoneOnly = renderToStaticMarkup(<OverviewScreen />);
  expect(phoneOnly).toContain("Phone Local");
  expect(phoneOnly).toContain("No computers paired");
  expect(phoneOnly).not.toContain("Computers offline");

  useEnvironments.mockReturnValue({
    environments: [
      phone,
      { environmentId: EnvironmentId.make("computer"), connection: { phase: "offline" } },
    ],
    isReady: true,
  });
  expect(renderToStaticMarkup(<OverviewScreen />)).toContain("Computers offline");
});

it("identifies each board card by status and marks only the active subagent", () => {
  setup();
  const environmentId = EnvironmentId.make("computer");
  const thread = (id: string, overrides: Partial<EnvironmentThreadShell> = {}) => ({
    environmentId,
    id: ThreadId.make(id),
    projectId: ProjectId.make("project"),
    title: id,
    updatedAt: "2026-01-01T00:00:00.000Z",
    pendingBackgroundTasks: [],
    ...overrides,
  });
  const delegatedFrom = {
    environmentId,
    threadId: ThreadId.make("Parent task"),
    title: "Parent task",
  };
  useThreadShells.mockReturnValue([
    thread("Parent task"),
    thread("Active agent", {
      delegatedFrom,
      runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
    }),
    thread("Finished agent", { delegatedFrom }),
    thread("Approval task", { hasPendingApprovals: true }),
    thread("Failed task", { runtime: { status: "failed" } as EnvironmentThreadShell["runtime"] }),
    thread("Done task"),
  ]);

  const markup = renderToStaticMarkup(<OverviewScreen initialViewMode="board" />);
  for (const [title, status] of [
    ["Parent task", "In progress"],
    ["Approval task", "Waiting for approval"],
    ["Failed task", "Failed"],
    ["Done task", "Completed"],
  ]) {
    const card = markup
      .split(`data-testid="board-card-computer:${title}"`)[1]
      ?.split("board-card-")[0];
    expect(card).toContain(status);
  }
  expect(markup.match(/aria-description="In progress"/g)).toHaveLength(1);
  expect(markup).toMatch(/aria-description="In progress"[^>]*>[^]*?Active agent/);
});
