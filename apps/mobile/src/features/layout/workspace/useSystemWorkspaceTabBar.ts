import { isDuoDevice } from "../../../lib/device-type";
import { Platform } from "react-native";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useDeviceType, useNativeLayoutMetrics } from "../../../native/native-layout-metrics";
import { useHasJsOnlyPrimaryNavigationTab } from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { workspaceUsesColumns } from "./workspace-tabs-state";

function useWorkspacePage() {
  const workspace = useWorkspaceTabs();
  return (
    workspace !== null && !workspaceUsesColumns(workspace.state.selectedTab, workspace.settingsOpen)
  );
}

export function useSidebarWorkspaceTabs(): "picker" | "toolbar" | null {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const metrics = useNativeLayoutMetrics();
  const page = useWorkspacePage();
  const jsOnlyPrimaryTab = useHasJsOnlyPrimaryNavigationTab();
  if (Platform.OS !== "ios" || !layout.usesSplitView || page) return null;
  if (deviceType === "pad") return jsOnlyPrimaryTab ? "toolbar" : null;
  // Portrait Duo has no system rail; keep its tabs in the sidebar like iPad.
  if (deviceType === "duo-unfolded" && (metrics?.verticalBarEdge ?? "none") === "none")
    return jsOnlyPrimaryTab ? "toolbar" : "picker";
  return (metrics?.verticalBarEdge ?? "none") === "none" ? "toolbar" : null;
}

export function useCompactWorkspaceTabs() {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const jsOnlyPrimaryTab = useHasJsOnlyPrimaryNavigationTab();
  // The compact glass picker reserves the trailing edge for a separate compose button,
  // unless a JS-only tab is pinned to the primary bar (prebuilt SidebarTabBar drops unknown keys).
  return (
    Platform.OS === "ios" &&
    !jsOnlyPrimaryTab &&
    deviceType !== "pad" &&
    deviceType !== "phone" &&
    !layout.usesSplitView &&
    !isDuoDevice(deviceType)
  );
}

/** The workspace tab bar floats with compose beside it. Before iOS 26 UITabBar is opaque and
 * full width, so it sits flush and compose stays in the header. */
export function useFloatingWorkspaceTabs() {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const jsOnlyPrimaryTab = useHasJsOnlyPrimaryNavigationTab();
  return (
    NATIVE_LIQUID_GLASS_SUPPORTED &&
    !jsOnlyPrimaryTab &&
    (compactTabs || (deviceType === "pad" && !layout.usesSplitView))
  );
}

export function useSystemWorkspaceTabBar() {
  const deviceType = useDeviceType();
  const { layout } = useAdaptiveWorkspaceLayout();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const compactTabs = useCompactWorkspaceTabs();
  const jsOnlyPrimaryTab = useHasJsOnlyPrimaryNavigationTab();
  return (
    Platform.OS === "ios" &&
    (deviceType === "phone" ||
      jsOnlyPrimaryTab ||
      (deviceType !== "pad" && layout.variant !== "medium")) &&
    sidebarTabs === null &&
    !compactTabs
  );
}
