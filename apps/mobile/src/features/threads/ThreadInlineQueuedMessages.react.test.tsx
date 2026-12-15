import { RunId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("react-native", () => ({
  Pressable: (props: {
    testID?: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) => (
    <button
      type="button"
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1 },
  View: (props: { testID?: string; children?: ReactNode }) => (
    <div data-testid={props.testID}>{props.children}</div>
  ),
}));
vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => <svg>{props.children}</svg>,
  Path: () => <path />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { queueWorkflowAtom: vi.fn() },
  threadEnvironment: { promoteQueuedRun: "promote", resumeThreadQueue: "resume" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(),
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => <span />,
}));
vi.mock("../../components/ui/GlimmerPixelFox", () => ({
  GlimmerPixelFox: () => <span />,
}));
vi.mock("../../custom/AssistantHubPanel", () => ({
  AssistantAvatarSvg: () => <span />,
}));
vi.mock("../layout/workspace/WorkspaceDrawerContext", () => ({
  DrawerMenuButton: () => <button type="button" />,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useOptionalAppearancePreferences: () => null,
}));

import { formatCompactEffortLabel, formatCompactModelShortName } from "./ThreadFloatingHeader";
import { ThreadInlineQueuedBubbleList } from "./ThreadInlineQueuedMessages";

describe("ThreadInlineQueuedBubbleList", () => {
  it("renders queued message text, footer hint, and triggers Send now action", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onSendNow = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    const runId = RunId.make("run-queued-1");
    try {
      act(() => {
        root.render(
          <ThreadInlineQueuedBubbleList
            appearance="light"
            canSendNow
            onSendNow={onSendNow}
            items={[
              {
                runId,
                text: "顺便确认 1280 宽下额度条有没有对齐。",
                attachmentCount: 0,
              },
            ]}
          />,
        );
      });

      expect(container.textContent).toContain("顺便确认 1280 宽下额度条有没有对齐。");
      expect(container.textContent).toContain("Send after this turn");
      const btn = container.querySelector<HTMLButtonElement>(
        `[data-testid="thread-inline-queued-send-now-${runId}"]`,
      );
      expect(btn).not.toBeNull();
      act(() => {
        btn!.click();
      });
      expect(onSendNow).toHaveBeenCalledWith(runId);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});

describe("ThreadFloatingHeader compact model formatters", () => {
  it("shortens model names and effort labels to fit the top capsule", () => {
    expect(formatCompactModelShortName("Claude Opus 4.6", "claude-opus-4-6")).toBe("Opus");
    expect(formatCompactModelShortName("Claude Sonnet 4.6", "claude-sonnet-4-6")).toBe("Sonnet");
    expect(formatCompactModelShortName("Gemini 4 Neon", "gemini-4-neon")).toBe("Neon");
    expect(formatCompactModelShortName("GPT-5.4", "gpt-5.4")).toBe("5.4");
    expect(formatCompactModelShortName("GPT 6.2 Sol", "gpt-6.2-sol")).toBe("Sol");
    expect(formatCompactEffortLabel("High", true)).toBe("高");
    expect(formatCompactEffortLabel("超高", true)).toBe("超高");
    expect(formatCompactEffortLabel("Persistent", true)).toBe("持续");
    expect(formatCompactEffortLabel("Extra High", true)).toBe("超高");
    expect(formatCompactEffortLabel("Ultra", true)).toBe("极高");
    expect(formatCompactEffortLabel("High", false)).toBe("High");
  });
});
