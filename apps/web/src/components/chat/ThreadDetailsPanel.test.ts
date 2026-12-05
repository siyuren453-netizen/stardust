import { expect, it } from "vite-plus/test";
import { availableInspectorTabs, hasContinuationRecords } from "./threadDetailsTabs";
import { parseInspectorTab, resolveInspectorTab } from "../../inspectorTabs";
it("hides empty sections and falls back from retired or unavailable tabs to an available tab", () => {
  const available = availableInspectorTabs({
    hasHistory: false,
    hasSubtasks: false,
    hasProject: true,
  });
  expect(available).toEqual(["project"]);
  expect(parseInspectorTab("artifacts")).toBeNull();
  expect(parseInspectorTab("run")).toBeNull();
  expect(resolveInspectorTab(parseInspectorTab("artifacts"), available)).toBe("project");
  expect(resolveInspectorTab("subtasks", available)).toBe("project");
  expect(resolveInspectorTab("history", available)).toBe("project");
  expect(
    availableInspectorTabs({
      hasHistory: true,
      hasSubtasks: true,
      hasProject: true,
    }),
  ).toEqual(["project", "subtasks", "history"]);
});

it("keeps archived continuation records discoverable but excludes deleted children and forks", () => {
  const root = { id: "root", lineage: { relationshipToParent: null }, deletedAt: null };
  const child = { ...root, id: "child", continuedFromThreadId: "root", archivedAt: "2026-01-01" };
  expect(hasContinuationRecords(root, [])).toBe(false);
  expect(hasContinuationRecords(root, [child])).toBe(true);
  expect(hasContinuationRecords(child, [])).toBe(true);
  expect(hasContinuationRecords(root, [{ ...child, deletedAt: "2026-01-02" }])).toBe(false);
  expect(hasContinuationRecords(root, [{ ...child, forkedFrom: "root" }])).toBe(false);
});
