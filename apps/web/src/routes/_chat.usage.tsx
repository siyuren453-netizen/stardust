import { createFileRoute, redirect } from "@tanstack/react-router";

import { UsagePage } from "../components/usage/UsagePage";

export const Route = createFileRoute("/_chat/usage")({
  validateSearch: (raw: Record<string, unknown>): { details?: true | undefined } =>
    raw.details === true ? { details: true as const } : {},
  beforeLoad: ({ search }) => {
    if (!search.details) throw redirect({ to: "/settings/accounts", replace: true });
  },
  component: UsagePage,
});
