import { createFileRoute } from "@tanstack/react-router";

import { SystemMetricsPage } from "../custom/SystemMetricsPage";

export const Route = createFileRoute("/_chat/metrics")({
  component: SystemMetricsPage,
});
