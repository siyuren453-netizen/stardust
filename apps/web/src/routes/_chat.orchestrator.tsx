import { createFileRoute } from "@tanstack/react-router";

import { MasterOrchestratorPage } from "../custom/MasterOrchestratorPage";

export const Route = createFileRoute("/_chat/orchestrator")({
  component: MasterOrchestratorPage,
});
