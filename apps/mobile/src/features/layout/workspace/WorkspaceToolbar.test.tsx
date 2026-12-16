import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { WorkspaceToolbar } from "./WorkspaceToolbar";

const harness = vi.hoisted(() => ({
  searchMode: "resting",
  query: "",
  items: [] as NativeStackHeaderItem[],
}));

vi.mock("@react-navigation/native", () => ({
  useFocusEffect: () => {},
  useIsFocused: () => true,
  useNavigation: () => ({ navigate: vi.fn() }),
  useNavigationState: () => false,
  useRoute: () => ({}),
}));
vi.mock("expo-glass-effect", () => ({ GlassContainer: () => null }));
vi.mock("react-native", () => ({}));
vi.mock("../../../state/active-new-task", () => ({ useActiveNewTask: () => null }));
vi.mock("../../../native/native-layout-metrics", () => ({ useDeviceType: () => "phone" }));
vi.mock("../../../native/native-glass", () => ({ NATIVE_LIQUID_GLASS_SUPPORTED: true }));
vi.mock("../../../native/StackHeader", () => ({
  useScreenOptionsWriter: () => null,
  NativeStackScreenOptions: ({ options }: { options: NativeStackNavigationOptions }) => {
    if (options.unstable_headerRightItems)
      harness.items = options.unstable_headerRightItems({ tintColor: undefined });
    return null;
  },
}));
vi.mock("../../../components/ui/nativeHeaderMenu.ios", () => ({
  createNativeHeaderMenu: () => null,
}));
vi.mock("../../settings/components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));
vi.mock("../../settings/settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    availableTargets: [],
    selectedIds: null,
    selectedProjectKey: null,
  }),
}));
vi.mock("../../keyboard/hardwareKeyboardCommands", () => ({
  useHardwareKeyboardCommand: () => {},
}));
vi.mock("../AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
  useWorkspacePaneState: () => ({ panes: { primarySidebarVisible: false } }),
}));
vi.mock("./WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({
    settingsOpen: false,
    state: {
      selectedTab: "threads",
      tabs: { threads: { searchMode: harness.searchMode, query: harness.query } },
    },
  }),
}));
vi.mock("./useSystemWorkspaceTabBar", () => ({
  useFloatingWorkspaceTabs: () => false,
  useSidebarWorkspaceTabs: () => null,
}));
vi.mock("./WorkspaceSectionToolbar", () => ({ WorkspaceTabToolbarButtons: () => null }));
vi.mock("./useWorkspaceCompose", () => ({
  useWorkspaceCompose: () => ({ label: "New thread", onPress: vi.fn() }),
}));

it.each([
  { mode: "resting", query: "", searchButton: true },
  { mode: "expanded", query: "", searchButton: true },
  { mode: "expanded", query: "project", searchButton: false },
])(
  "shares a native capsule and yields search to the active field ($mode $query)",
  ({ mode, query, searchButton }) => {
    harness.searchMode = mode;
    harness.query = query;
    harness.items = [];
    renderToStaticMarkup(<WorkspaceToolbar onNewTask={vi.fn()} />);
    expect(harness.items).toMatchObject([
      { type: "button", identifier: "workspace-compose", sharesBackground: true },
      ...(searchButton
        ? [{ type: "button", identifier: "workspace-search", sharesBackground: true }]
        : []),
    ]);
  },
);
