import { describe, expect, it } from "vite-plus/test";

import { connectedFeatures } from "../layout/workspace/optional-features";
import { filterSettingsSections } from "./settings-search";
import { buildSettingsListSections } from "./SettingsRouteScreen.logic";

const TITLES = {
  tools: "Tools",
  computers: "Computers",
  accounts: "Accounts",
  settings: "Settings",
  about: "About",
};

describe("buildSettingsListSections", () => {
  it("places Mail alongside File Transfer and System Metrics in tools", () => {
    const sections = buildSettingsListSections({
      query: "",
      primaryTabs: [],
      connections: [
        { id: "FileTransfer" },
        { id: "Mail" },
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
      "Mail",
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

  it.each(["邮箱", "邮件", "mail", "email"])("finds the pinned Mail tool via %s", (query) => {
    const sections = buildSettingsListSections({
      query,
      primaryTabs: ["mail"],
      connections: [{ id: "Mail", label: "Mail" }],
      overflowRows: [],
      indexSections: [],
      titles: TITLES,
    });
    expect(filterSettingsSections(sections, query, connectedFeatures([]))).toEqual([
      { title: TITLES.tools, rows: [{ id: "Mail", label: "Mail" }] },
    ]);
  });

  it("keeps quota visible without a cloud account and finds pinned guard and quota", () => {
    const guard =
      "Core entries must not move into More or Me. Optional entries must follow their switches.";
    const list = (query: string) =>
      filterSettingsSections(
        buildSettingsListSections({
          query,
          primaryTabs: ["threads", "assistants", "usage", "aiGuard"],
          connections: [
            { id: "aiGuard", label: "AI Guard" },
            { id: "SettingsUsage", label: "Quota" },
            { id: "FileTransfer", label: "File Transfer" },
          ],
          overflowRows: [],
          indexSections: [],
          titles: TITLES,
        }),
        query,
        connectedFeatures([]),
      );
    expect(list(""), guard).toEqual([
      { title: TITLES.tools, rows: [{ id: "FileTransfer", label: "File Transfer" }] },
      { title: TITLES.accounts, showQuotaSummary: true, rows: [] },
    ]);
    for (const [query, id] of [
      ["守卫", "aiGuard"],
      ["guard", "aiGuard"],
      ["额度", "SettingsUsage"],
      ["互传", "FileTransfer"],
    ] as const) {
      expect(
        list(query).flatMap((section) => section.rows.map((row) => row.id)),
        guard,
      ).toEqual([id]);
      expect(list(query).some((section) => section.showQuotaSummary)).toBe(false);
    }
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
