import { describe, expect, it } from "vite-plus/test";
import { parseInspectorTab, resolveInspectorTab } from "./inspectorTabs";

describe("inspector tab preference", () => {
  it("only accepts known tabs and ignores retired artifacts/run tabs", () => {
    expect(parseInspectorTab("history")).toBe("history");
    expect(parseInspectorTab("subtasks")).toBe("subtasks");
    expect(parseInspectorTab("project")).toBe("project");
    expect(parseInspectorTab("artifacts")).toBeNull();
    expect(parseInspectorTab("run")).toBeNull();
    expect(parseInspectorTab("diff")).toBeNull();
    expect(parseInspectorTab(null)).toBeNull();
  });
  it("restores the remembered tab when available, else falls back to project or the first available", () => {
    expect(resolveInspectorTab("history", ["project", "history"])).toBe("history");
    expect(resolveInspectorTab("history", ["project"])).toBe("project");
    expect(resolveInspectorTab(null, ["project", "subtasks", "history"])).toBe("project");
    expect(resolveInspectorTab(null, ["subtasks", "history"])).toBe("subtasks");
  });
});
