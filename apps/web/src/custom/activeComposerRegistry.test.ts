import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  __resetActiveComposerRegistryForTests,
  appendComposerSnippet,
  focusActiveComposerTarget,
  insertTextIntoActiveComposer,
  markActiveComposerTarget,
  registerActiveComposerTarget,
  resolveActiveCaptureTarget,
  resolveActiveComposerTarget,
} from "./activeComposerRegistry";

describe("activeComposerRegistry", () => {
  afterEach(() => {
    __resetActiveComposerRegistryForTests();
  });

  it("routes text insertion and capture target to the focused secondary split pane instead of primary", () => {
    const primaryRef = {
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-primary"),
    };
    const secondaryRef = {
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-secondary"),
    };
    const primaryInsert = vi.fn(() => true);
    const secondaryInsert = vi.fn(() => true);
    const secondaryFocus = vi.fn();

    const unregisterPrimary = registerActiveComposerTarget({
      id: "pane:primary",
      kind: "thread",
      draftTarget: primaryRef,
      insertText: primaryInsert,
    });
    const unregisterSecondary = registerActiveComposerTarget({
      id: "pane:secondary",
      kind: "thread",
      draftTarget: secondaryRef,
      insertText: secondaryInsert,
      focus: secondaryFocus,
    });

    markActiveComposerTarget("pane:primary");
    expect(resolveActiveCaptureTarget()).toEqual(primaryRef);

    markActiveComposerTarget("pane:secondary");
    expect(resolveActiveCaptureTarget()).toEqual(secondaryRef);
    expect(insertTextIntoActiveComposer("请核对副窗格")).toEqual({
      inserted: true,
      kind: "thread",
    });
    expect(secondaryInsert).toHaveBeenCalledWith("请核对副窗格");
    expect(primaryInsert).not.toHaveBeenCalled();
    expect(focusActiveComposerTarget()).toBe(true);
    expect(secondaryFocus).toHaveBeenCalled();

    unregisterSecondary();
    expect(resolveActiveCaptureTarget()).toEqual(primaryRef);
    unregisterPrimary();
  });

  it("routes quick prompt insertion to mounted group rooms or assistant pages and skips hidden panes", () => {
    const roomInsert = vi.fn(() => true);
    const hiddenInsert = vi.fn(() => true);
    const unregisterRoom = registerActiveComposerTarget({
      id: "rooms:active",
      kind: "rooms",
      insertText: roomInsert,
    });
    const unregisterHidden = registerActiveComposerTarget({
      id: "pane:hidden",
      kind: "thread",
      hidden: true,
      insertText: hiddenInsert,
    });

    markActiveComposerTarget("pane:hidden");
    expect(resolveActiveComposerTarget()?.id).toBe("rooms:active");
    expect(insertTextIntoActiveComposer("大家一起讨论")).toEqual({
      inserted: true,
      kind: "rooms",
    });
    expect(roomInsert).toHaveBeenCalledWith("大家一起讨论");
    expect(hiddenInsert).not.toHaveBeenCalled();

    unregisterHidden();
    unregisterRoom();
  });

  it("appends snippets cleanly with paragraph spacing", () => {
    expect(appendComposerSnippet("", "hello")).toBe("hello");
    expect(appendComposerSnippet("first", "second")).toBe("first\n\nsecond");
    expect(appendComposerSnippet("first\n", "second")).toBe("first\nsecond");
  });
});
