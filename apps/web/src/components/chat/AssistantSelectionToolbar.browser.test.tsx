import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import { KeepAliveHiddenContext } from "./backgroundThread";

const THREAD_REF = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
};

function ToolbarHarness({
  hidden,
  tall = false,
  onCite = vi.fn(() => true),
}: {
  hidden: boolean;
  tall?: boolean;
  onCite?: () => boolean;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <KeepAliveHiddenContext value={hidden}>
      <div
        ref={setViewport}
        data-assistant-citation-viewport="true"
        style={{ height: 400, overflow: "auto" }}
      >
        <div
          data-assistant-citation-source={MessageId.make("msg-1")}
          data-assistant-citation-environment={THREAD_REF.environmentId}
          data-assistant-citation-thread={THREAD_REF.threadId}
        >
          <p
            data-testid="answer-text"
            style={
              tall ? { minHeight: `${window.innerHeight + 600}px`, padding: "40px 0" } : undefined
            }
          >
            {tall
              ? Array.from(
                  { length: 80 },
                  (_, index) => `Line ${index + 1} selectable assistant copy.`,
                ).join("\n")
              : "Selectable assistant response snippet."}
          </p>
        </div>
        <AssistantSelectionToolbar viewport={viewport} threadRef={THREAD_REF} onCite={onCite} />
      </div>
    </KeepAliveHiddenContext>
  );
}

function selectNodeText(element: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

describe("AssistantSelectionToolbar", () => {
  it("dismisses its floating portal immediately when KeepAliveHiddenContext becomes true", async () => {
    await using screen = await render(<ToolbarHarness hidden={false} />, { router: false });
    const text = screen.container.querySelector<HTMLElement>("[data-testid=answer-text]")!;
    selectNodeText(text);

    await expect
      .poll(() =>
        document.querySelector(
          '[role="group"][aria-label*="Cite"], [role="group"][aria-label*="引用"]',
        ),
      )
      .not.toBeNull();

    await screen.rerender(<ToolbarHarness hidden={true} />);

    await expect
      .poll(() =>
        document.querySelector(
          '[role="group"][aria-label*="Cite"], [role="group"][aria-label*="引用"]',
        ),
      )
      .toBeNull();
    window.getSelection()?.removeAllRanges();
  });

  it("keeps the toolbar visible and clamped inside the viewport for selections taller than the window", async () => {
    await using screen = await render(<ToolbarHarness hidden={false} tall />, { router: false });
    const text = screen.container.querySelector<HTMLElement>("[data-testid=answer-text]")!;
    selectNodeText(text);

    await expect
      .poll(() => {
        const toolbar = document.querySelector<HTMLElement>(
          '[role="group"][aria-label*="Cite"], [role="group"][aria-label*="引用"]',
        );
        return toolbar ? getComputedStyle(toolbar).visibility : null;
      })
      .toBe("visible");

    const toolbar = document.querySelector<HTMLElement>(
      '[role="group"][aria-label*="Cite"], [role="group"][aria-label*="引用"]',
    )!;
    const rect = toolbar.getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(8);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight - 8);
    window.getSelection()?.removeAllRanges();
  });
});
