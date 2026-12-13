import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { isPhoneLocalEnvironmentId, type EnvironmentId } from "@t3tools/contracts";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useFileTransferActionState } from "../../custom/useFileTransferActionState";

export function useFileTransferAction(environmentId: EnvironmentId | null): AppBarAction {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const transfer = useFileTransferActionState(focused);
  return {
    accessibilityLabel: transfer.accessibilityLabel,
    icon: transfer.highlighted ? "arrow.left.arrow.right.circle.fill" : "arrow.left.arrow.right",
    badgeDot: transfer.highlighted,
    separateBackground: false,
    onPress: () =>
      navigation.dispatch(
        StackActions.push(
          "FileTransfer",
          environmentId && !isPhoneLocalEnvironmentId(environmentId)
            ? { environmentId }
            : undefined,
        ),
      ),
  };
}
