import { useRoute } from "@react-navigation/native";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { AppBar } from "../../../components/ui/AppBar";
import { GlimmerHeaderTitle } from "../../../components/ui/GlimmerHeaderTitle";
import { usePaneRole } from "../../../components/ui/Pane";
import { ScreenContent as SettingsScreenContent } from "../../../components/ui/ScreenContent";
import { useSelectWorkspaceTab } from "../../layout/workspace/useSelectWorkspaceTab";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useCompactWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";
import { RainyWindowBackground } from "../../threads/RainyWindowBackground";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";
import { useSettingsPageBack } from "../useSettingsPageBack";
import {
  ScreenScrollViewBottomInset,
  ScreenScrollViewSurface,
} from "../../../components/ui/ScreenScrollView";

export { SettingsScreenContent };

export function SettingsScreen(
  props: Pick<
    AppBarProps,
    | "title"
    | "actions"
    | "refresh"
    | "trailing"
    | "search"
    | "menus"
    | "guardBack"
    | "confirm"
    | "subtitle"
  > & {
    readonly children: ReactNode;
    readonly workspaceRoot?: boolean;
  },
) {
  const route = useRoute();
  const selectTab = useSelectWorkspaceTab();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const back = useSettingsPageBack();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const tokens = useGlimmerDepthTokens(themeAppearance);
  const isSidebar = usePaneRole() === "sidebar";
  const workspaceRoot =
    props.workspaceRoot === true || (Platform.OS === "ios" && route.name === "Settings");
  const isRainyWindow = !isSidebar && themeId === "rainy-window";
  const useRainyHeaderTitle = isRainyWindow && workspaceRoot && props.title.length > 0;
  const rainyHeaderTitleNode = useRainyHeaderTitle ? (
    <GlimmerHeaderTitle title={props.title} appearance={themeAppearance} fit />
  ) : undefined;

  const surfaceClassName = isRainyWindow ? "bg-transparent" : "bg-screen";

  return (
    <View
      collapsable={false}
      className={`flex-1 ${surfaceClassName}`}
      style={!isRainyWindow ? { backgroundColor: tokens.bgCanvas } : undefined}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
      <AppBar
        title={props.title}
        titleContent={rainyHeaderTitleNode}
        iosTitleContent={rainyHeaderTitleNode}
        confirm={props.confirm}
        subtitle={props.subtitle}
        actions={props.actions}
        refresh={props.refresh}
        search={props.search}
        trailing={props.trailing}
        menus={props.menus}
        onBack={workspaceRoot ? undefined : back}
        onBackToList={
          !workspaceRoot && route.name === "Settings" ? () => selectTab("threads") : undefined
        }
        guardBack={props.guardBack}
        hideBottomBorder
      />
      <ScreenScrollViewBottomInset value={deviceType === "pad" || compactTabs ? 80 : 0}>
        <ScreenScrollViewSurface value={surfaceClassName}>
          <SettingsScreenContent>{props.children}</SettingsScreenContent>
        </ScreenScrollViewSurface>
      </ScreenScrollViewBottomInset>
    </View>
  );
}
