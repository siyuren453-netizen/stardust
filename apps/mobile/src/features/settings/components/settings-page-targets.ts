import type { ConnectedFeatures } from "../../layout/workspace/optional-features";

/** Settings pages a Settings row opens. */
export const SETTINGS_PAGE_TARGETS = [
  "SettingsEnvironments",
  "SettingsNotifications",
  "SettingsThreads",
  "SettingsAbout",
  "SettingsArchive",
  "SettingsAppearance",
  "SettingsLanguage",
  "SettingsNavigation",
  "SettingsOrganization",
  "SettingsProjectOverview",
  "SettingsEnvironmentSourceControl",
  "SettingsWorktrees",
  "SettingsLabs",
  "SettingsEnvironmentMaintenance",
  "SettingsProviderAccounts",
  "SettingsQuotaPool",
  "SettingsPhoneLocalControl",
  "SettingsKeyboard",
  "SettingsVoice",
  "SettingsFollowUp",
  "SettingsScheduledTasks",
  "SettingsProjectGrouping",
  "SettingsClientStorage",
  "SettingsDiagnostics",
  "SettingsOpenSourceLicenses",
  "SettingsUsage",
] as const;

export type SettingsPageTarget = (typeof SETTINGS_PAGE_TARGETS)[number];

export type SettingsLegalDocumentTarget = "SettingsLegal";

/** Keep routes registered for existing links even when their list entries are off. */
export function settingsEntryAvailable(id: string, features: ConnectedFeatures) {
  switch (id) {
    case "SettingsScheduledTasks":
      return features.scheduledTasksEnabled;
    case "Workflows":
      return features.workflowsEnabled;
    case "pullRequests":
      return features.pullRequestsEnabled;
    case "issues":
    case "SettingsIssueTracker":
      return features.issuesEnabled;
    default:
      return true;
  }
}
