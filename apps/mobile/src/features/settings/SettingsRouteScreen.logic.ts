import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { NavigationTab } from "../layout/workspace/navigation-tab-order";

export interface SettingsSectionData<TRow extends { readonly id: string }> {
  readonly title?: string;
  readonly showQuotaSummary?: boolean;
  readonly rows: readonly TRow[];
}

export function buildSettingsListSections<TRow extends { readonly id: string }>(input: {
  readonly query: string;
  readonly primaryTabs: readonly NavigationTab[];
  readonly connections: readonly TRow[];
  readonly overflowRows: readonly TRow[];
  readonly indexSections: readonly SettingsSectionData<TRow>[];
  readonly titles: Record<"computers" | "tools" | "accounts" | "settings" | "about", string>;
}): SettingsSectionData<TRow>[] {
  const rows = new Map(
    [
      ...input.connections,
      ...input.indexSections.flatMap((section) => section.rows),
      ...input.overflowRows,
    ].map((row) => [row.id, row]),
  );
  if (!input.query.trim() && input.primaryTabs.includes("usage")) rows.delete("SettingsUsage");
  const showQuotaSummary = !input.query.trim() && rows.has("aiGuard");
  if (!input.query.trim() && input.primaryTabs.includes("aiGuard")) rows.delete("aiGuard");
  const take = (...ids: string[]) =>
    ids.flatMap((id) => {
      const row = rows.get(id);
      rows.delete(id);
      return row ? [row] : [];
    });
  const computers = take("SettingsEnvironments", "SettingsPhoneLocalControl");
  const tools = take(
    "Mail",
    "FileTransfer",
    "SystemMetrics",
    "SettingsScheduledTasks",
    ...input.overflowRows.filter((row) => row.id !== "aiGuard").map((row) => row.id),
  );
  const accounts = take("account", "aiGuard", "SettingsUsage");
  const about = take("SettingsAbout", "releaseNotes");
  const settings = [...take("SettingsAppearance"), ...rows.values()];
  return [
    { title: input.titles.computers, rows: computers },
    { title: input.titles.tools, rows: tools },
    { title: input.titles.accounts, rows: accounts, showQuotaSummary },
    { title: input.titles.settings, rows: settings },
    { title: input.titles.about, rows: about },
  ].filter((section) => section.showQuotaSummary || section.rows.length);
}

export function resolveAgentAwarenessPlatformPresentation(
  platform: string,
  resolve: MessageResolver = m,
): {
  readonly supported: boolean;
  readonly subtitle: string | undefined;
} {
  return platform === "ios" || platform === "android"
    ? { supported: true, subtitle: undefined }
    : { supported: false, subtitle: resolve(msg("Unavailable on this platform")) };
}
