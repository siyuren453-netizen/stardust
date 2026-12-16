import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentId, PHONE_LOCAL_ENV_ID } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { DraftThreadHeader, NewTaskFallbackHeader } from "./DraftThreadHeader";

const state = vi.hoisted(() => ({
  actions: [] as readonly AppBarAction[],
  dispatch: vi.fn(),
  unread: false,
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, View: "div" }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: state.dispatch }),
  useIsFocused: () => true,
  StackActions: { push: (name: string, params: unknown) => ({ type: "PUSH", name, params }) },
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: vi.fn() }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../lib/useGlimmerDepthTokens", () => ({ useGlimmerDepthTokens: () => ({}) }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: { actions: AppBarAction[] }) => {
    state.actions = props.actions;
    return null;
  },
}));
vi.mock("../layout/workspace/WorkspaceDrawerContext", () => ({ DrawerMenuButton: () => null }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../state/vcs", () => ({
  vcsActionManager: { runStackedAction: vi.fn() },
  vcsEnvironment: { status: vi.fn() },
}));
vi.mock("../../state/use-vcs-action-state", () => ({
  useVcsActionState: () => ({ currentLabel: null, hookName: null }),
}));
vi.mock("../../custom/useFileTransferBadge", () => ({ useFileTransferBadge: () => state.unread }));
vi.mock("../../custom/fileTransferManager", () => ({
  useFileTransferManagerSnapshot: () => ({ activeTask: null }),
}));
vi.mock("./ThreadGitControls", () => ({
  useThreadGitMenuDefinition: () => null,
  threadTerminalMenu: () => null,
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
  useWorkspacePaneState: () => ({ panes: {} }),
}));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", () => ({
  useWorkspaceBackNavigation: () => vi.fn(),
}));

it.each([false, true])("keeps transfer available over a new draft (phone only: %s)", (local) => {
  const environmentId = EnvironmentId.make(local ? PHONE_LOCAL_ENV_ID : "chosen-computer");
  state.unread = local;
  state.dispatch.mockClear();
  renderToStaticMarkup(
    <DraftThreadHeader
      thread={{ environmentId } as never}
      project={{ title: "Demo" } as never}
      cwd={local ? null : "/demo"}
    />,
  );
  const transfer = state.actions.find((a) => a.accessibilityLabel.startsWith("File Transfer"));
  expect(transfer?.accessibilityLabel).toBe(local ? "File Transfer, new items" : "File Transfer");
  expect(state.actions.some((a) => a.icon === "folder")).toBe(!local);
  transfer!.onPress();
  expect(state.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "PUSH",
    name: "FileTransfer",
    params: local ? undefined : { environmentId },
  });
});

it("keeps transfer reachable before the first model loads", () => {
  const environmentId = EnvironmentId.make("offline-computer");
  state.dispatch.mockClear();
  state.unread = false;
  renderToStaticMarkup(<NewTaskFallbackHeader environmentId={environmentId} onBack={vi.fn()} />);
  expect(state.actions).toMatchObject([
    { accessibilityLabel: "File Transfer", icon: "arrow.left.arrow.right" },
  ]);
  state.actions[0]!.onPress();
  expect(state.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "PUSH",
    name: "FileTransfer",
    params: { environmentId },
  });
});
