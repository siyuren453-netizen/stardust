import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { BackHandler, Keyboard } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { useFileTransferActionState } from "../../../custom/useFileTransferActionState";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { WorkspaceBrandTitle } from "./WorkspaceBrandTitle";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import type { WorkspaceListHeaderProps } from "./WorkspaceListHeader.types";

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabs();
  const isTabActive = workspace?.isTabActive;
  const homeFocused = useNavigationState((state) => state.routes[state.index]?.name === "Home");
  const listFocused =
    homeFocused && (workspace === null || workspace.state.selectedTab === "threads");
  const { search, sidebar } = props;
  const onSearchQueryChange = search.onChangeText;
  const searching = search.active;
  const openSearch = () => {
    sidebar?.onRequestVisibility();
    search.onActiveChange(true);
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);

  const closeSearch = () => {
    onSearchQueryChange("");
    search.onActiveChange(false);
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

  const fileTransfer = useFileTransferActionState(listFocused && !!props.onOpenFileTransfer);

  return (
    <AppBar
      title={gt("Glimmer", { $context: "app brand name" })}
      hideBottomBorder
      titleContent={<WorkspaceBrandTitle onOpenEnvironments={props.onOpenEnvironments} />}
      search={{
        value: search.value,
        onChangeText: onSearchQueryChange,
        placeholder: search.placeholder,
        accessibilityLabel: search.accessibilityLabel,
        active: searching,
        onOpen: openSearch,
        onClose: closeSearch,
      }}
      actions={[
        ...(props.onOpenFileTransfer
          ? [
              {
                icon: "arrow.left.arrow.right" as const,
                accessibilityLabel: fileTransfer.accessibilityLabel,
                badgeDot: fileTransfer.highlighted,
                selected: fileTransfer.transferring,
                onPress: props.onOpenFileTransfer,
              },
            ]
          : []),
        {
          icon: "square.and.pencil",
          accessibilityLabel: gt("New chat"),
          onPress: props.onStartNewTask,
        },
      ]}
      menus={
        props.filter.items.length > 0
          ? [
              {
                title: gt("Filter threads"),
                icon: props.filter.customized
                  ? "line.3.horizontal.decrease.circle.fill"
                  : "line.3.horizontal.decrease.circle",
                items: props.filter.items,
              },
            ]
          : undefined
      }
    />
  );
}
