import type { WidgetEnvironment } from "expo-widgets";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@expo/ui/swift-ui", () => ({
  HStack: "HStack",
  Image: "Image",
  Spacer: "Spacer",
  Text: "Text",
  VStack: "VStack",
}));

vi.mock("@expo/ui/swift-ui/modifiers", () => {
  const modifier = (value: unknown) => value;
  return {
    containerBackground: modifier,
    font: modifier,
    foregroundStyle: modifier,
    frame: modifier,
    layoutPriority: modifier,
    lineLimit: modifier,
    resizable: modifier,
    widgetURL: (url: string) => ({ widgetURL: url }),
  };
});

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, layout: unknown) => layout,
}));

import type { AgentActivityRowProps } from "./AgentActivity";
import { AgentActivityWidget } from "./AgentActivityWidget";

function row(overrides: Partial<AgentActivityRowProps> = {}): AgentActivityRowProps {
  return {
    environmentId: "env-1",
    threadId: "thread-1",
    projectTitle: "Project",
    threadTitle: "Thread",
    modelTitle: "Model",
    phase: "running",
    status: "Working",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deepLink: "/threads/env-1/thread-1",
    ...overrides,
  };
}

function environment(overrides: Partial<WidgetEnvironment> = {}): WidgetEnvironment {
  return {
    widgetFamily: "systemMedium",
    colorScheme: "dark",
    widgetRenderingMode: "fullColor",
    isLuminanceReduced: false,
    ...overrides,
  } as WidgetEnvironment;
}

describe("AgentActivityWidget", () => {
  it("renders Chinese Glimmer fallback copy before the app publishes and on the Lock Screen", () => {
    const emptyLockScreen = JSON.stringify(
      AgentActivityWidget(undefined, environment({ widgetFamily: "accessoryRectangular" })),
    );
    expect(emptyLockScreen).toContain("微光");
    expect(emptyLockScreen).toContain("打开微光以加载智能体动态");
    expect(emptyLockScreen).not.toContain("T3 Code");

    const loadedEmpty = JSON.stringify(
      AgentActivityWidget({ activities: [] }, environment({ widgetFamily: "systemSmall" })),
    );
    expect(loadedEmpty).toContain("没有活跃的智能体");
  });

  it("builds widget deep links with the Glimmer scheme by default and honors urlScheme", () => {
    const defaultTree = JSON.stringify(AgentActivityWidget({ activities: [row()] }, environment()));
    expect(defaultTree).toContain('"widgetURL":"glimmer://threads/env-1/thread-1"');
    expect(defaultTree).not.toContain("t3code://");

    const customTree = JSON.stringify(
      AgentActivityWidget({ urlScheme: "t3code-preview", activities: [row()] }, environment()),
    );
    expect(customTree).toContain('"widgetURL":"t3code-preview://threads/env-1/thread-1"');

    const invalidSchemeTree = JSON.stringify(
      AgentActivityWidget({ urlScheme: "bad scheme", activities: [row()] }, environment()),
    );
    expect(invalidSchemeTree).toContain('"widgetURL":"glimmer://threads/env-1/thread-1"');

    const protocolRelativeTree = JSON.stringify(
      AgentActivityWidget(
        { activities: [row({ deepLink: "//evil.example/path" })] },
        environment(),
      ),
    );
    expect(protocolRelativeTree).not.toContain("widgetURL");
  });
});
