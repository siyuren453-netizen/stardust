import { describe, expect, it } from "vite-plus/test";

import { buildSettingsListSections } from "./SettingsRouteScreen.logic";

const TITLES = {
  tools: "Tools and settings",
  workspace: "Workspace",
  connections: "Connections",
};

describe("buildSettingsListSections", () => {
  it("places SystemMetrics right after FileTransfer in tools and omits it from connections", () => {
    const sections = buildSettingsListSections({
      connections: [
        { id: "FileTransfer" },
        { id: "account" },
        { id: "SettingsEnvironments" },
        { id: "SystemMetrics" },
        { id: "SettingsNotifications" },
      ],
      overflowRows: [],
      indexSections: [
        {
          rows: [
            { id: "SettingsOrganization" },
            { id: "SettingsAppearance" },
            { id: "SettingsFollowUp" },
          ],
        },
        {
          title: "Agents",
          rows: [{ id: "SettingsProviderAccounts" }, { id: "SettingsScheduledTasks" }],
        },
      ],
      titles: TITLES,
    });

    const tools = sections.find((section) => section.title === TITLES.tools);
    const connections = sections.find((section) => section.title === TITLES.connections);

    expect(tools?.rows.map((row) => row.id)).toEqual([
      "FileTransfer",
      "SystemMetrics",
      "SettingsScheduledTasks",
      "SettingsAppearance",
    ]);
    expect(connections?.rows.map((row) => row.id)).toEqual(["account", "SettingsNotifications"]);
    expect(connections?.rows.some((row) => row.id === "SystemMetrics")).toBe(false);
    expect(
      sections
        .filter((section) => section.title !== TITLES.tools)
        .flatMap((section) => section.rows.map((row) => row.id)),
    ).not.toContain("SystemMetrics");
  });
});
