import { createFileRoute } from "@tanstack/react-router";

import { PanoramicOverviewPage } from "../custom/PanoramicOverviewPage";

export const Route = createFileRoute("/_chat/overview")({
  validateSearch: (raw: Record<string, unknown>): { view?: "list" | "board" } =>
    raw.view === "board" || raw.view === "list" ? { view: raw.view } : {},
  component: PanoramicOverviewPage,
});
