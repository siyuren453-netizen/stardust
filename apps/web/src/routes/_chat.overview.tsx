import { createFileRoute } from "@tanstack/react-router";

import { PanoramicOverviewPage } from "../custom/PanoramicOverviewPage";

export const Route = createFileRoute("/_chat/overview")({
  component: PanoramicOverviewPage,
});
