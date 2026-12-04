import { createFileRoute } from "@tanstack/react-router";

import { PanoramicFlowView } from "../custom/PanoramicOverviewPage";

export const Route = createFileRoute("/_chat/board")({
  component: PanoramicFlowView,
});
