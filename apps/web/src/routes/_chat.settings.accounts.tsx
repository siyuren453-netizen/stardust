import { createFileRoute } from "@tanstack/react-router";
import { AccountsAndLimitsPage } from "../components/usage/AccountsAndLimitsPage";

export const Route = createFileRoute("/_chat/settings/accounts")({
  component: AccountsAndLimitsPage,
});
