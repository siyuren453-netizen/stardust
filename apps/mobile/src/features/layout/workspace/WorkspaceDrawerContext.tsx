import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { createContext, use, useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet } from "react-native";
import Svg, { Path } from "react-native-svg";

import { getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import type { OverviewViewMode } from "./workspace-drawer-model";

export interface WorkspaceDrawerController {
  readonly isOpen: boolean;
  readonly openDrawer: () => void;
  readonly closeDrawer: () => void;
  readonly toggleDrawer: () => void;
  readonly overviewViewMode: OverviewViewMode;
  readonly setOverviewViewMode: (mode: OverviewViewMode) => void;
}

const WorkspaceDrawerContext = createContext<WorkspaceDrawerController | null>(null);

export function WorkspaceDrawerProvider(props: { readonly children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [overviewViewMode, setOverviewViewMode] = useState<OverviewViewMode>("list");

  const openDrawer = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    setIsOpen(true);
  };

  const closeDrawer = () => {
    setIsOpen(false);
  };

  const toggleDrawer = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    setIsOpen((current) => !current);
  };

  return (
    <WorkspaceDrawerContext
      value={{
        isOpen,
        openDrawer,
        closeDrawer,
        toggleDrawer,
        overviewViewMode,
        setOverviewViewMode,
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
 */
export function DrawerMenuButton(props: {
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
}) {
  const gt = useGT();
  const drawer = useWorkspaceDrawer();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);

  return (
    <Pressable
      testID="workspace-drawer-trigger"
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? gt("Open sidebar drawer")}
      onPress={props.onPress ?? drawer?.openDrawer}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 9999,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.pillBg,
        borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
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
