import { useRequestedToolHost } from "../layout/workspace/ToolHost";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";

import { AssistantHubWorkspaceView } from "./AssistantHubWorkspaceView";

export type AssistantHubRouteParams = {
  readonly environmentId?: string | string[];
};

export function AssistantHubRouteScreen({
  route,
}: StaticScreenProps<AssistantHubRouteParams | undefined>) {
  const navigation = useNavigation();
  const initialEnvironmentId = useRequestedToolHost(route.params?.environmentId);

  const goBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.getParent()?.goBack();
    }
  };

  return (
    <AssistantHubWorkspaceView
      key={initialEnvironmentId}
      mode="route"
      initialEnvironmentId={initialEnvironmentId}
      onBack={goBack}
    />
  );
}
