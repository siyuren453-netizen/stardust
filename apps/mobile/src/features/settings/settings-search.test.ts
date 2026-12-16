import { describe, expect, it } from "vite-plus/test";

import { connectedFeatures } from "../layout/workspace/optional-features";
import { filterSettingsSections } from "./settings-search";

const off = connectedFeatures([]);
const on = { ...off, pullRequestsEnabled: true, issuesEnabled: true };
const SECTIONS = [
  { rows: [{ id: "SettingsUsage", label: "Usage" }] },
  {
    title: "Connections",
    rows: [
      { id: "account", label: "T3 Account" },
      { id: "SettingsEnvironments", label: "Environments" },
    ],
  },
  {
    title: "Interface",
    rows: [
      { id: "SettingsAppearance", label: "Appearance" },
      { id: "SettingsKeyboard", label: "Keyboard" },
      { id: "SettingsVoice", label: "Voice" },
    ],
  },
  {
    title: "Server settings",
    rows: [
      { id: "SettingsProviderAccounts", label: "Provider accounts" },
      { id: "SettingsEnvironmentSourceControl", label: "Source control & issues" },
    ],
  },
];

function visible(query: string) {
  return filterSettingsSections(SECTIONS, query, on).map((section) => [
    section.title ?? null,
    section.rows.map((row) => row.label),
  ]);
}

describe("filterSettingsSections", () => {
  it.each([
    {
      query: "",
      expected: SECTIONS.map((section) => [
        section.title ?? null,
        section.rows.map((row) => row.label),
      ]),
    },
    { query: "   ", expected: visible("") },
    { query: "appear", expected: [["Interface", ["Appearance"]]] },
    { query: "KEYBOARD", expected: [["Interface", ["Keyboard"]]] },
    { query: "dark mode", expected: [["Interface", ["Appearance"]]] },
    { query: "microphone", expected: [["Interface", ["Voice"]]] },
    { query: "agent credits", expected: [["Server settings", ["Source control & issues"]]] },
    {
      query: "server settings",
      expected: [["Server settings", ["Provider accounts", "Source control & issues"]]],
    },
    {
      query: "accounts",
      expected: [["Server settings", ["Provider accounts"]]],
    },
    { query: "usage", expected: [[null, ["Usage"]]] },
    { query: "额度", expected: [[null, ["Usage"]]] },
    { query: "tokens", expected: [[null, ["Usage"]]] },
    { query: "zzzz", expected: [] },
  ])("$query", ({ query, expected }) => {
    expect(visible(query)).toEqual(expected);
  });

  it("finds the connection page even when its title is the computer name", () => {
    const rows = [{ id: "SettingsEnvironments", label: "Mac mini" }];
    for (const query of ["Environments", "电脑", "Mac mini"]) {
      expect(filterSettingsSections([{ rows }], query, off)).toEqual([{ rows }]);
    }
  });

  it("filters both the Me list and search keywords using each connected feature", () => {
    const rule =
      "Core entries must not move into More or Me. Optional entries must follow their switches.";
    const rows = [
      { id: "FileTransfer", label: "File Transfer" },
      { id: "SettingsEnvironmentSourceControl", label: "Source control" },
      { id: "pullRequests", label: "Pulls" },
      { id: "issues", label: "Issues" },
      { id: "SettingsScheduledTasks", label: "Scheduled tasks" },
      { id: "Workflows", label: "Workflows" },
    ];
    const ids = (query: string, features = off) =>
      filterSettingsSections([{ rows }], query, features).flatMap((section) =>
        section.rows.map((row) => row.id),
      );
    const always = ["FileTransfer", "SettingsEnvironmentSourceControl"];
    expect(ids(""), rule).toEqual(always);
    expect(ids("default branch"), rule).toEqual(["SettingsEnvironmentSourceControl"]);
    for (const [feature, id, query] of [
      ["pullRequestsEnabled", "pullRequests", "pull requests"],
      ["issuesEnabled", "issues", "issues"],
      ["scheduledTasksEnabled", "SettingsScheduledTasks", "cron"],
      ["workflowsEnabled", "Workflows", "workflows"],
    ] as const) {
      const enabled = { ...off, [feature]: true };
      expect(ids(query), rule).toEqual([]);
      expect(ids("", enabled), rule).toEqual([...always, id]);
      expect(ids(query, enabled), rule).toContain(id);
    }
    for (const query of ["agent credits", "co-authors"]) {
      expect(ids(query), rule).toEqual([]);
      expect(ids(query, on), rule).toEqual(["SettingsEnvironmentSourceControl"]);
    }
  });

  it("drops sections that start empty", () => {
    expect(filterSettingsSections([{ rows: [] }, ...SECTIONS], "", on).length).toBe(
      SECTIONS.length,
    );
  });
});
