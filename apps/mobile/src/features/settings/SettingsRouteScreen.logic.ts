import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export const SETTINGS_TOOL_ROW_IDS = [
  "FileTransfer",
  "SystemMetrics",
  "SettingsScheduledTasks",
  "SettingsAppearance",
] as const;

export interface SettingsSectionData<TRow extends { readonly id: string }> {
  readonly title?: string;
  readonly rows: readonly TRow[];
}

export function buildSettingsListSections<TRow extends { readonly id: string }>(input: {
  readonly connections: readonly TRow[];
  readonly overflowRows: readonly TRow[];
  readonly indexSections: readonly SettingsSectionData<TRow>[];
  readonly titles: {
    readonly tools: string;
    readonly workspace: string;
    readonly connections: string;
  };
}): SettingsSectionData<TRow>[] {
  const toolIds: readonly string[] = SETTINGS_TOOL_ROW_IDS;
  const rows = [...input.connections, ...input.indexSections.flatMap((section) => section.rows)];
  const tools = toolIds.flatMap((id) => rows.filter((row) => row.id === id));
  return [
    { title: input.titles.tools, rows: tools },
    ...(input.overflowRows.length
      ? [{ title: input.titles.workspace, rows: input.overflowRows }]
      : []),
    {
      title: input.titles.connections,
      rows: input.connections.filter(
        (row) => !toolIds.includes(row.id) && row.id !== "SettingsEnvironments",
      ),
    },
    ...input.indexSections.map((section) => ({
      ...section,
      rows: section.rows.filter((row) => !toolIds.includes(row.id)),
    })),
  ].filter((section) => section.rows.length > 0);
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
