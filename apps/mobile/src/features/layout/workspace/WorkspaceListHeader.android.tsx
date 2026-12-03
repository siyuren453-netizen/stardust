import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { BackHandler, Keyboard } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { GlimmerHeaderTitle } from "../../../components/ui/GlimmerHeaderTitle";
import { useFileTransferBadge } from "../../../custom/useFileTransferBadge";
import { useFileTransferManagerSnapshot } from "../../../custom/fileTransferManager";
import { getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceBrandTitle } from "./WorkspaceBrandTitle";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import {
  workspaceListFilterIcon,
  type WorkspaceListHeaderProps,
} from "./WorkspaceListHeader.types";

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const workspace = useWorkspaceTabs();
  const isTabActive = workspace?.isTabActive;
  const homeFocused = useNavigationState((state) => state.routes[state.index]?.name === "Home");
  const listFocused =
    homeFocused && (workspace === null || workspace.state.selectedTab === "threads");
  const connectionState = useWorkspaceConnectionState();
  const { search, sidebar } = props;
  const onSearchQueryChange = search.onChangeText;
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || search.value.length > 0;
  const openSearch = () => {
    sidebar?.onRequestVisibility();
    setSearchOpen(true);
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);

  const closeSearch = () => {
    onSearchQueryChange("");
    setSearchOpen(false);
    Keyboard.dismiss();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler while searching to close search on Android back
  useEffect(() => {
    if (!searching || !listFocused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // Frozen Home screens can keep effects alive after a detail route opens.
      const state = navigation.getState();
      if (
        !state ||
        state.routes[state.index]?.name !== "Home" ||
        isTabActive?.("threads") === false
      )
        return false;
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else closeSearch();
      return true;
    });
    return () => subscription.remove();
  }, [closeSearch, searching, listFocused, navigation, isTabActive]);

  const hasUnreadTransfers = useFileTransferBadge(listFocused);
  const { activeTask: activeFileTransfer } = useFileTransferManagerSnapshot();
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;
  const fileTransferLabel =
    activeFileTransfer === null
      ? hasUnreadTransfers
        ? gt("File Transfer, new items")
        : gt("File Transfer")
      : activeFileTransfer.percent !== null
        ? gt("File Transfer, {percent}% complete", { percent: activeFileTransfer.percent })
        : gt("File Transfer, transferring");

  const actions = props.onOpenFileTransfer
    ? [
        {
          icon: "arrow.left.arrow.right" as const,
          accessibilityLabel: fileTransferLabel,
          tintColor: rainyTokens?.accent,
          badgeDot: activeFileTransfer !== null || hasUnreadTransfers,
          selected: activeFileTransfer !== null,
          onPress: props.onOpenFileTransfer,
        },
      ]
    : [];

  return (
    <AppBar
      title={gt("Glimmer", { $context: "app brand name" })}
      hideBottomBorder={isRainyWindow && (!sidebar || themeAppearance === "dark")}
      titleContent={
        isRainyWindow && !sidebar ? (
          <WorkspaceConnectionTitle
            grow
            onPress={props.onOpenEnvironments}
            brand={
              <GlimmerHeaderTitle
                title={gt("Glimmer", { $context: "app brand name" })}
                appearance={themeAppearance}
                fit
              />
            }
          />
        ) : (
          <WorkspaceBrandTitle
            accessibilityLabel={props.accessibilityLabel}
            onOpenEnvironments={props.onOpenEnvironments}
          />
        )
      }
      search={{
        value: search.value,
        onChangeText: onSearchQueryChange,
        placeholder: search.placeholder,
        accessibilityLabel: search.accessibilityLabel,
        active: searching,
        onOpen: openSearch,
        onClose: closeSearch,
      }}
      actions={actions.length > 0 ? actions : undefined}
      menus={
        connectionState.hasConnections
          ? [
              {
                title: gt("Filter threads"),
                icon: workspaceListFilterIcon(props.filter.customized),
                items: props.filter.items,
              },
            ]
          : undefined
      }
    />
  );
}
