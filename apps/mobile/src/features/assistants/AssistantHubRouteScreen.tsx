import { EnvironmentId } from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";

import { AssistantHubWorkspaceView } from "./AssistantHubWorkspaceView";

export type AssistantHubRouteParams = {
  readonly environmentId?: string | string[];
};

function firstParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw !== undefined && raw.trim().length > 0 ? raw.trim() : null;
}

export function AssistantHubRouteScreen({
  route,
}: StaticScreenProps<AssistantHubRouteParams | undefined>) {
  const navigation = useNavigation();
  const routeEnvironmentRaw = firstParam(route.params?.environmentId);
  const initialEnvironmentId = routeEnvironmentRaw ? EnvironmentId.make(routeEnvironmentRaw) : null;

  const goBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.getParent()?.goBack();
    }
  };

  return (
    <AssistantHubWorkspaceView
      mode="route"
      initialEnvironmentId={initialEnvironmentId}
      onBack={goBack}
    />
  );
}
