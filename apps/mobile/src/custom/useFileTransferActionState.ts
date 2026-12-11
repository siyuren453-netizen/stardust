import { useGT } from "gt-react-native";

import { useFileTransferManagerSnapshot } from "./fileTransferManager";
import { useFileTransferBadge } from "./useFileTransferBadge";

export function useFileTransferActionState(visible: boolean) {
  const gt = useGT();
  const hasUnread = useFileTransferBadge(visible);
  const { activeTask } = useFileTransferManagerSnapshot();
  const accessibilityLabel =
    activeTask === null
      ? hasUnread
        ? gt("File Transfer, new items")
        : gt("File Transfer")
      : activeTask.percent !== null
        ? gt("File Transfer, {percent}% complete", { percent: activeTask.percent })
        : gt("File Transfer, transferring");
  return {
    accessibilityLabel,
    highlighted: activeTask !== null || hasUnread,
    transferring: activeTask !== null,
  };
}
