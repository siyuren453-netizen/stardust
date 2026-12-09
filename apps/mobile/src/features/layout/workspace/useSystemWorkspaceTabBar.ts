import { useState } from "react";

/**
 * Glimmer v3 unifies phone and tablet navigation into the sidebar drawer / pinned sidebar,
 * so legacy iOS bottom tab bars, floating tab pills, and sidebar tab pickers are disabled.
 */
export function useSidebarWorkspaceTabs(): "picker" | "toolbar" | null {
  const [value] = useState<"picker" | "toolbar" | null>(null);
  return value;
}

export function useCompactWorkspaceTabs(): boolean {
  const [value] = useState(false);
  return value;
}

export function useFloatingWorkspaceTabs(): boolean {
  const [value] = useState(false);
  return value;
}

export function useSystemWorkspaceTabBar(): boolean {
  const [value] = useState(false);
  return value;
}
