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
  View: (props: { testID?: string; children?: ReactNode }) => (
    <div data-testid={props.testID}>{props.children}</div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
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
