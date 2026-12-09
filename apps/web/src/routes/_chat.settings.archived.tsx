import { createFileRoute, redirect } from "@tanstack/react-router";

import { setSidebarArchivedFilter } from "../components/sidebar/SidebarArchivedView";

export const Route = createFileRoute("/_chat/settings/archived")({
  beforeLoad: () => {
    setSidebarArchivedFilter(true);
    throw redirect({ to: "/", replace: true });
  },
});
