import type { WidgetEnvironment } from "expo-widgets";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@expo/ui/jetpack-compose", () => ({
  Box: "Box",
  Button: "Button",
  Column: "Column",
  getMaterialColors: () => ({
    surface: "#111111",
    onSurface: "#ffffff",
    onSurfaceVariant: "#aaaaaa",
    surfaceVariant: "#222222",
    error: "#ff4444",
  }),
  Image: "Image",
  Row: "Row",
  Spacer: "Spacer",
  Text: "Text",
}));

vi.mock("@expo/ui/jetpack-compose/modifiers", () => {
  const modifier = (...args: unknown[]) => args;
  return {
    background: modifier,
    cornerRadius: modifier,
    fillMaxSize: modifier,
    fillMaxWidth: modifier,
    height: modifier,
    padding: modifier,
    paddingAll: modifier,
    size: modifier,
    width: modifier,
  };
});

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, layout: unknown) => layout,
}));

import { SubscriptionUsage } from "./SubscriptionUsage.android";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

const environment = {
  colorScheme: "dark",
  width: 320,
  height: 200,
} as WidgetEnvironment;

describe("SubscriptionUsage (Android)", () => {
  it("renders Chinese Glimmer fallback copy before the app publishes a snapshot", () => {
    const rendered = JSON.stringify(
      SubscriptionUsage({} as SubscriptionUsageSnapshot, environment),
    );
    expect(rendered).toContain("打开微光以连接");
    expect(rendered).toContain("点按以在微光中连接");
    expect(rendered).not.toContain("Open T3");
    expect(rendered).not.toContain("in T3");
  });

  it("uses Chinese Glimmer fallback copy for stale and overflowed rows", () => {
    const freshExpiry = Date.parse("2099-01-01T00:00:00.000Z");
    const rendered = JSON.stringify(
      SubscriptionUsage(
        {
          checkedAt: Date.parse("2026-01-01T00:00:00.000Z"),
          providers: [
            {
              name: "Codex",
              detail: "订阅剩余",
              expiresAt: 1,
              totalWindows: 1,
              windows: [{ kind: "session", label: "5h", remaining: 80, reset: "12:00" }],
            },
            {
              name: "Claude",
              detail: "订阅剩余",
              expiresAt: freshExpiry,
              totalWindows: 4,
              windows: [{ kind: "session", label: "5h", remaining: 75, reset: "12:00" }],
            },
          ],
        },
        environment,
      ),
    );
    expect(rendered).toContain("打开微光以刷新");
    expect(rendered).toContain("微光中还有 3 个");
    expect(rendered).not.toContain("Open T3");
    expect(rendered).not.toContain("more in T3");
  });
});
