import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@expo/ui/swift-ui", () => ({
  HStack: "HStack",
  ProgressView: "ProgressView",
  Spacer: "Spacer",
  Text: "Text",
  VStack: "VStack",
}));

vi.mock("@expo/ui/swift-ui/modifiers", () => {
  const modifier = (value: unknown) => value;
  return {
    accessibilityElement: modifier,
    accessibilityLabel: modifier,
    containerBackground: modifier,
    environment: modifier,
    fixedSize: modifier,
    font: modifier,
    foregroundStyle: modifier,
    frame: modifier,
    layoutPriority: modifier,
    lineLimit: modifier,
    progressViewStyle: modifier,
    tint: modifier,
    widgetURL: (url: string) => ({ widgetURL: url }),
  };
});

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, layout: unknown) => layout,
}));

import SubscriptionUsage from "./SubscriptionUsage";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

const render = SubscriptionUsage as unknown as (
  props: Partial<SubscriptionUsageSnapshot>,
  environment: Record<string, unknown>,
) => unknown;

describe("SubscriptionUsage (iOS)", () => {
  it("renders Chinese Glimmer fallback copy before the app publishes a snapshot", () => {
    const medium = JSON.stringify(
      render(
        {},
        { widgetFamily: "systemMedium", colorScheme: "dark", widgetRenderingMode: "fullColor" },
      ),
    );
    expect(medium).toContain("打开微光以连接");
    expect(medium).toContain("点按以在微光中连接");
    expect(medium).not.toContain("Open T3");
    expect(medium).not.toContain("in T3");

    const lockScreen = JSON.stringify(
      render(
        {},
        {
          widgetFamily: "accessoryRectangular",
          colorScheme: "dark",
          widgetRenderingMode: "fullColor",
        },
      ),
    );
    expect(lockScreen).toContain("打开微光");
    expect(lockScreen).not.toContain("Open T3");
  });

  it("uses Chinese Glimmer fallback copy for stale and overflow windows and preserves widget url", () => {
    const freshExpiry = Date.parse("2099-01-01T00:00:00.000Z");
    const tree = JSON.stringify(
      render(
        {
          url: "glimmer://settings/usage?tab=limits",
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
              windows: [
                { kind: "session", label: "5h", remaining: 75, reset: "12:00" },
                { kind: "weekly", label: "7d", remaining: 60, reset: "Mon" },
              ],
            },
          ],
        },
        {
          widgetFamily: "systemMedium",
          colorScheme: "dark",
          widgetRenderingMode: "fullColor",
          date: new Date("2026-01-01T00:05:00.000Z"),
        },
      ),
    );
    expect(tree).toContain('"widgetURL":"glimmer://settings/usage?tab=limits"');
    expect(tree).toContain("打开微光以刷新");
    expect(tree).toContain("微光中还有 2 个");
    expect(tree).not.toContain("Open T3");
    expect(tree).not.toContain("more in T3");
  });

  it("does not let an exhausted Antigravity 3P shared pool drag healthy Gemini tightest remaining to 0%", () => {
    const freshExpiry = Date.parse("2099-01-01T00:00:00.000Z");
    const lockScreen = JSON.stringify(
      render(
        {
          checkedAt: Date.parse("2026-01-01T00:00:00.000Z"),
          providers: [
            {
              name: "Antigravity",
              colors: { light: "#8c7bd1", dark: "#8c7bd1" },
              detail: "订阅剩余",
              expiresAt: freshExpiry,
              totalWindows: 3,
              windows: [
                { kind: "session", label: "Gemini 5h", remaining: 98, reset: "12:00" },
                { kind: "weekly", label: "Gemini Weekly", remaining: 98, reset: "Mon" },
                { kind: "third_party", label: "Claude & GPT Weekly", remaining: 0, reset: "Mon" },
              ],
            },
          ],
        },
        {
          widgetFamily: "accessoryRectangular",
          colorScheme: "dark",
          widgetRenderingMode: "fullColor",
          date: new Date("2026-01-01T00:05:00.000Z"),
        },
      ),
    );
    expect(lockScreen).toContain("剩余 98%");
    expect(lockScreen).not.toContain("剩余 0%");
  });
});
