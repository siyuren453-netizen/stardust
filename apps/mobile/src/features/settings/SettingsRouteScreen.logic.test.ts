import { describe, expect, it } from "vite-plus/test";

import { buildSettingsListSections } from "./SettingsRouteScreen.logic";

const TITLES = {
  tools: "Tools",
  computers: "Computers",
  accounts: "Accounts",
  settings: "Settings",
  about: "About",
};

describe("buildSettingsListSections", () => {
  it("places SystemMetrics right after FileTransfer in tools and omits it from connections", () => {
    const sections = buildSettingsListSections({
      query: "",
      primaryTabs: [],
      connections: [
        { id: "FileTransfer" },
        { id: "account" },
        { id: "SettingsEnvironments" },
        { id: "SystemMetrics" },
        { id: "SettingsNotifications" },
      ],
      overflowRows: [{ id: "aiGuard" }],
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

    expect(
      sections.find((section) => section.title === TITLES.accounts)?.rows.map((row) => row.id),
    ).toEqual(["account", "aiGuard"]);
    const tools = sections.find((section) => section.title === TITLES.tools);
    const connections = sections.find((section) => section.title === TITLES.computers);

    expect(tools?.rows.map((row) => row.id)).toEqual([
      "FileTransfer",
      "SystemMetrics",
      "SettingsScheduledTasks",
    ]);
    expect(connections?.rows.map((row) => row.id)).toEqual(["SettingsEnvironments"]);
    expect(connections?.rows.some((row) => row.id === "SystemMetrics")).toBe(false);
    expect(
      sections
        .filter((section) => section.title !== TITLES.tools)
        .flatMap((section) => section.rows.map((row) => row.id)),
    ).not.toContain("SystemMetrics");
  });

  it("keeps tools in their group and makes pinned quota searchable", () => {
    const input = {
      primaryTabs: ["fileTransfer", "systemMetrics", "usage"] as const,
      connections: [
        { id: "SettingsEnvironments" },
        { id: "SettingsPhoneLocalControl" },
        { id: "SettingsUsage" },
        { id: "FileTransfer" },
        { id: "SystemMetrics" },
        { id: "SettingsNotifications" },
      ],
      overflowRows: [],
      indexSections: [],
      titles: TITLES,
    };
    const ids = (query: string) =>
      buildSettingsListSections({ ...input, query }).flatMap(({ rows }) =>
        rows.map(({ id }) => id),
      );
    expect(ids("  ")).toEqual([
      "SettingsEnvironments",
      "SettingsPhoneLocalControl",
      "FileTransfer",
      "SystemMetrics",
      "SettingsNotifications",
    ]);
    expect(ids("mac").sort()).toEqual(input.connections.map(({ id }) => id).sort());
  });
});
