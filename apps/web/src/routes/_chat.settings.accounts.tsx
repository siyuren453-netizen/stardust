import { createFileRoute } from "@tanstack/react-router";
import { AccountsAndLimitsPage } from "../components/usage/AccountsAndLimitsPage";

function SettingsAccountsRoute() {
  return (
    <div
      data-settings-accounts-shell=""
      className="flex min-h-0 flex-1 flex-col [&_[data-page-top-bar]+div]:!px-0 [&_[data-page-top-bar]+div]:!pt-0 [&_[data-page-top-bar]+div]:!pb-0 [&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*]:mx-auto [&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*]:w-full [&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*]:max-w-4xl [&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*]:px-5 sm:[&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*]:px-6 [&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*:first-child]:pt-6 [&_[data-page-top-bar]+div:not(:has([data-settings-page-scroll]))>*:last-child]:pb-12"
    >
      <AccountsAndLimitsPage />
    </div>
  );
}

export const Route = createFileRoute("/_chat/settings/accounts")({
  component: SettingsAccountsRoute,
});
