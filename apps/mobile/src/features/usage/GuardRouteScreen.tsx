import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import type { GuardTab } from "@t3tools/shared/custom/guard";
import { AiGuardTool } from "../../custom/AiGuardTool";
import { useSettingsPageBack } from "../settings/useSettingsPageBack";

export function GuardRouteScreen({
  route,
}: StaticScreenProps<{ environmentId: EnvironmentId; tab: GuardTab } | undefined>) {
  const onBack = useSettingsPageBack();
  return (
    <AiGuardTool
      onBack={onBack}
      environmentId={route.params?.environmentId}
      initialTab={route.params?.tab}
    />
  );
}
