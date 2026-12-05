import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", () => ({
  NavigationContext: {},
}));
vi.mock("../native/v5-workspace-context", () => ({
  NativeWorkspaceTabActivityContext: {},
}));
vi.mock("./appState", () => ({
  useAppActive: () => true,
}));

import { isTabScreenActive } from "./useTabScreenActive";

describe("isTabScreenActive", () => {
  it("requires focused route, foreground app, active workspace tab slot, and non-header-only mount", () => {
    expect(isTabScreenActive({ focused: true, appActive: true })).toBe(true);
    expect(
      isTabScreenActive({ focused: true, appActive: true, tabActive: true, headerOnly: false }),
    ).toBe(true);
    expect(isTabScreenActive({ focused: false, appActive: true, tabActive: true })).toBe(false);
    expect(isTabScreenActive({ focused: true, appActive: false, tabActive: true })).toBe(false);
    expect(isTabScreenActive({ focused: true, appActive: true, tabActive: false })).toBe(false);
    expect(isTabScreenActive({ focused: true, appActive: true, headerOnly: true })).toBe(false);
  });
});
