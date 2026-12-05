import { NavigationContext } from "@react-navigation/native";
import { use, useSyncExternalStore } from "react";

import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";
import { useAppActive } from "./appState";

export function isTabScreenActive(input: {
  readonly focused: boolean;
  readonly appActive: boolean;
  readonly tabActive?: boolean | undefined;
  readonly headerOnly?: boolean | undefined;
}): boolean {
  return input.focused && input.appActive && input.tabActive !== false && input.headerOnly !== true;
}

function useOptionalNavigationFocused(): boolean {
  const navigation = use(NavigationContext);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!navigation?.addListener) return () => undefined;
      const unsubFocus = navigation.addListener("focus", onStoreChange);
      const unsubBlur = navigation.addListener("blur", onStoreChange);
      return () => {
        unsubFocus();
        unsubBlur();
      };
    },
    () => (navigation?.isFocused ? navigation.isFocused() : true),
    () => true,
  );
}

/**
 * True only when this screen's route is focused, the app is in the foreground,
 * its iOS native workspace tab slot is active, and it is not mounted in header-only prewarm mode.
 */
export function useTabScreenActive(): boolean {
  const focused = useOptionalNavigationFocused();
  const appActive = useAppActive();
  const workspaceTabActivity = use(NativeWorkspaceTabActivityContext);
  return isTabScreenActive({
    focused,
    appActive,
    tabActive: workspaceTabActivity?.active,
    headerOnly: workspaceTabActivity?.headerOnly,
  });
}
