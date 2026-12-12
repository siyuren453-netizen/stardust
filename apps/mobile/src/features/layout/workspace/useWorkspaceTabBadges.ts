import { useUnreadFileTransferCount } from "../../../custom/useFileTransferBadge";
import { useThreadShells } from "../../../state/entities";
import type { NavigationTab } from "./navigation-tab-order";
import { pendingApprovalSessionKeys } from "./workspace-drawer-model";

export function useWorkspaceTabBadges(tabs: readonly (NavigationTab | "settings")[]) {
  const threads = useThreadShells();
  const approvals = pendingApprovalSessionKeys(threads).size;
  const unread = useUnreadFileTransferCount(tabs.includes("fileTransfer"));
  return { threads: approvals, fileTransfer: unread };
}
