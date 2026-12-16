import { useGT } from "gt-react";
import { inboxLabel, inboxReasonSource } from "~/i18n/inboxLabel";
import type { SidebarThreadSummary } from "../../types";

export function useInboxRequestLabel() {
  const gt = useGT();
  return (thread: SidebarThreadSummary, reason: string) => {
    switch (inboxReasonSource(reason)) {
      case "Needs approval":
        return thread.source?.pendingRuntimeRequest?.kind === "command"
          ? gt("Waiting for you to approve a command")
          : gt("Waiting for your approval");
      case "Needs an answer":
        return gt("Waiting for your answer");
      default:
        return inboxLabel(reason);
    }
  };
}
