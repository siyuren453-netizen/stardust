import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useContentBottomInset, useContentTopInset } from "../../../components/ui/useBarInset";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

export function useWorkspaceScrollInsets() {
  const safeArea = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const top = useContentTopInset();
  const bottom = Math.max(
    safeArea.bottom,
    useContentBottomInset(),
    workspace?.bottomClearance ?? 0,
  );
  return { marginTop: top, marginBottom: bottom };
}
