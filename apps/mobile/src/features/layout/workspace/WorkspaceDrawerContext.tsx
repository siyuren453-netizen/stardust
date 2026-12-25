import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { createContext, use, useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { AppText as Text } from "../../../components/ui/AppText";
import { getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "../adaptive-workspace-context";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { workspaceUsesColumns } from "./workspace-tabs-state";

export interface WorkspaceDrawerController {
  readonly isOpen: boolean;
  readonly openDrawer: () => void;
  readonly closeDrawer: () => void;
  readonly toggleDrawer: () => void;
}

const WorkspaceDrawerContext = createContext<WorkspaceDrawerController | null>(null);

export function WorkspaceDrawerProvider(props: { readonly children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const openDrawer = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    setIsOpen(true);
  };

  const closeDrawer = () => {
    setIsOpen(false);
  };

  const toggleDrawer = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    setIsOpen((current) => !current);
  };

  return (
    <WorkspaceDrawerContext
      value={{
        isOpen,
        openDrawer,
        closeDrawer,
        toggleDrawer,
      }}
    >
      {props.children}
    </WorkspaceDrawerContext>
  );
}

export function useWorkspaceDrawer(): WorkspaceDrawerController | null {
  return use(WorkspaceDrawerContext);
}

/**
 * 44x44 floating circular drawer trigger button matching 手机-01 / 手机-04 / 手机-07.
 * On tablet split views, toggles the primary sidebar when toggleable and hides when permanently pinned.
 */
export function DrawerMenuButton(props: {
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
}) {
  const gt = useGT();
  const drawer = useWorkspaceDrawer();
  const workspace = useWorkspaceTabs();
  const { layout, togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const { sidebarToggleable } = useWorkspacePaneState();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);

  // Only hide the drawer trigger when the unified v3 thread sidebar is permanently pinned alongside.
  const hasPinnedThreadSidebar =
    layout.usesSplitView &&
    !sidebarToggleable &&
    workspace !== null &&
    !workspace.settingsOpen &&
    workspace.state.selectedTab === "threads" &&
    workspaceUsesColumns(workspace.state.selectedTab, workspace.settingsOpen);

  if (!props.onPress && (!drawer || hasPinnedThreadSidebar)) {
    return null;
  }

  const canToggleSplitSidebar =
    layout.usesSplitView &&
    sidebarToggleable &&
    workspace !== null &&
    !workspace.settingsOpen &&
    workspace.state.selectedTab === "threads" &&
    workspaceUsesColumns(workspace.state.selectedTab, workspace.settingsOpen);

  const handlePress =
    props.onPress ?? (canToggleSplitSidebar ? togglePrimarySidebar : drawer?.openDrawer);

  return (
    <Pressable
      testID="workspace-drawer-trigger"
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? gt("Open sidebar drawer")}
      onPress={handlePress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 9999,
        borderCurve: "continuous",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.pillBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.line,
        opacity: pressed ? 0.78 : 1,
        ...tokens.cardShadow,
      })}
    >
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Path
          d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13"
          stroke={tokens.t1}
          strokeWidth={1.65}
          strokeLinecap="round"
        />
      </Svg>
    </Pressable>
  );
}

/**
 * Shared v3 mobile top bar matching 手机-09 through 手机-14 (m-top):
 * drawer button on the left, 20px title (or 17px title + subtitle), optional right control.
 */
export function V3PageTopBar(props: {
  readonly titleContent?: ReactNode;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly trailing?: ReactNode;
  readonly safeTop?: boolean | undefined;
  readonly onBack?: (() => void) | undefined;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);
  const topPad = props.safeTop === false ? 4 : Math.max(insets.top, 12) + 4;
  return (
    <View
      style={{
        paddingTop: topPad,
        paddingHorizontal: 12,
        paddingBottom: 6,
        flexDirection: "row",
        alignItems: "center",
        gap: props.subtitle ? 8 : 10,
      }}
    >
      {props.onBack ? (
        <Pressable
          testID="workspace-page-back-button"
          accessibilityRole="button"
          accessibilityLabel={gt("Back")}
          onPress={() => {
            Keyboard.dismiss();
            void Haptics.selectionAsync().catch(() => undefined);
            props.onBack?.();
          }}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: 9999,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: tokens.pillBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.line,
            opacity: pressed ? 0.78 : 1,
            ...tokens.cardShadow,
          })}
        >
          <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
            <Path
              d="M12.5 4.5L7 10l5.5 5.5"
              stroke={tokens.t1}
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Pressable>
      ) : (
        <DrawerMenuButton />
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        {props.titleContent ?? (
          <>
            <Text
              numberOfLines={1}
              style={{
                fontSize: props.subtitle ? 17 : 20,
                fontWeight: "600",
                lineHeight: props.subtitle ? 22 : 26,
                letterSpacing: props.subtitle ? -0.25 : -0.4,
                color: tokens.t1,
              }}
            >
              {props.title}
            </Text>
            {props.subtitle ? (
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  lineHeight: 15,
                  color: tokens.t3,
                }}
              >
                {props.subtitle}
              </Text>
            ) : null}
          </>
        )}
      </View>
      {props.trailing}
    </View>
  );
}
