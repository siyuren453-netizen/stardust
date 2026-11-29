import { type NavigationTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AssistantHubWorkspaceView } from "../../assistants/AssistantHubWorkspaceView";
import { PanoramicBoardScreen } from "../../board/PanoramicBoardScreen";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";

export function WorkspaceExtraTab(props: {
  tab: Extract<NavigationTab, "assistants" | "board" | "usage" | "workflows">;
}) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "assistants" ? (
        <AssistantHubWorkspaceView mode="workspace" />
      ) : props.tab === "board" ? (
        <PanoramicBoardScreen />
      ) : props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : (
        <UsageRouteScreen workspace />
      )}
    </>
  );
}
