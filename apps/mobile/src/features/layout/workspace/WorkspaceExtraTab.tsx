import { Activity, use } from "react";
import { AiGuardTool } from "../../../custom/AiGuardTool";
import { FileTransferTool } from "../../transfer/FileTransferRouteScreen";
import { MailTool } from "../../mail/MailRouteScreen";
import { SystemMetricsTool } from "../../metrics/SystemMetricsRouteScreen";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { AssistantHubWorkspaceView } from "../../assistants/AssistantHubWorkspaceView";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";
import type { SinglePageWorkspaceTab } from "./workspace-tabs-state";

export function WorkspaceExtraTab(props: { tab: SinglePageWorkspaceTab }) {
  const active = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "assistants" ? (
        <AssistantHubWorkspaceView mode="workspace" />
      ) : props.tab === "aiGuard" ? (
        <Activity mode={active ? "visible" : "hidden"}>
          <AiGuardTool />
        </Activity>
      ) : props.tab === "fileTransfer" ? (
        <Activity mode={active ? "visible" : "hidden"}>
          <FileTransferTool />
        </Activity>
      ) : props.tab === "mail" ? (
        <Activity mode={active ? "visible" : "hidden"}>
          <MailTool active={active} />
        </Activity>
      ) : props.tab === "systemMetrics" ? (
        <Activity mode={active ? "visible" : "hidden"}>
          <SystemMetricsTool />
        </Activity>
      ) : props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : (
        <UsageRouteScreen workspace />
      )}
    </>
  );
}
