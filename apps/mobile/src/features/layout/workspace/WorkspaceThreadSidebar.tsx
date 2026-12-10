import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Platform } from "react-native";
import { useNavigationState } from "@react-navigation/native";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { WorkspaceSidebarContent } from "./WorkspaceSidebarDrawer";

type Route = { readonly name: string; readonly params?: object };

function selectedThreadKey(state: { readonly index: number; readonly routes: readonly Route[] }) {
  const params = state.routes
    .slice(0, state.index + 1)
    .findLast((route) => route.name.startsWith("Thread"))?.params;
  if (
    !params ||
    !("environmentId" in params) ||
    !("threadId" in params) ||
    typeof params.environmentId !== "string" ||
    typeof params.threadId !== "string"
  ) {
    return null;
  }
  try {
    return scopedThreadKey(
      EnvironmentId.make(params.environmentId),
      ThreadId.make(params.threadId),
    );
  } catch {
    return null;
  }
}

/** Unified v3 sidebar column for tablet/landscape split view, matching the phone drawer. */
export function WorkspaceThreadSidebar() {
  const selectedThread = useNavigationState(selectedThreadKey);
  return (
    <WorkspaceSidebarContent
      mode="pinned"
      showNavigation={Platform.OS === "android"}
      selectedThreadKey={selectedThread}
    />
  );
}
