import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  MessageId,
  NonNegativeInt,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { use } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { KeepAliveHiddenContext } from "~/components/chat/backgroundThread";
import { readTimelinePosition } from "~/components/chat/timelineScrollAnchoring";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";

const mockEnv = vi.hoisted(() => ({
  isElectron: true,
}));

vi.mock("~/env", () => mockEnv);

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, layerMod] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: layerMod.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

vi.mock("~/custom/MailPage", () => ({
  MailPage: () => {
    const hidden = use(KeepAliveHiddenContext);
    return (
      <header
        data-liquid-workspace-header=""
        className={hidden ? undefined : "drag-region"}
        data-testid="mock-mail-page"
      />
    );
  },
}));

const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
const CODEX = ProviderInstanceId.make("codex");
const MODEL = { instanceId: CODEX, model: "gpt-5.4" };

function buildLongThread(name: string, turns: number): FakeThread {
  const id = ThreadId.make(name);
  const runs: OrchestrationV2Run[] = [];
  const items: OrchestrationV2TurnItem[] = [];
  let ordinal = 0;

  for (let turn = 0; turn < turns; turn += 1) {
    const runId = RunId.make(`${name}-run-${turn}`);
    const userMsgId = MessageId.make(`${name}-user-${turn}`);
    runs.push({
      id: runId,
      threadId: id,
      ordinal: turn + 1,
      providerInstanceId: MODEL.instanceId,
      modelSelection: MODEL,
      providerThreadId: null,
      userMessageId: userMsgId,
      rootNodeId: null,
      activeAttemptId: null,
      status: "completed",
      requestedAt: AT,
      startedAt: AT,
      completedAt: AT,
      checkpointId: null,
      contextHandoffId: null,
    });

    const baseItem = (itemId: string) => ({
      id: TurnItemId.make(itemId),
      threadId: id,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: ordinal++,
      status: "completed" as const,
      title: null,
      startedAt: AT,
      completedAt: AT,
      updatedAt: AT,
    });

    items.push({
      ...baseItem(`${name}-user-${turn}`),
      type: "user_message",
      messageId: userMsgId,
      text: `${name} prompt turn ${turn + 1}`,
      attachments: [],
      inputIntent: "turn_start",
      createdBy: "user",
      creationSource: "web",
    });

    items.push({
      ...baseItem(`${name}-cmd-${turn}`),
      type: "command_execution",
      input: `echo ${name}-${turn}`,
      output: `${name}-${turn}`,
      exitCode: 0,
    });

    items.push({
      ...baseItem(`${name}-file-${turn}`),
      type: "file_change",
      fileName: TrimmedNonEmptyString.make(`apps/web/src/routes/_chat.tsx`),
      additions: NonNegativeInt.make(4),
      deletions: NonNegativeInt.make(1),
    });

    items.push({
      ...baseItem(`${name}-assistant-${turn}`),
      type: "assistant_message",
      messageId: MessageId.make(`${name}-assistant-${turn}`),
      text: [
        `### ${name} reply #${turn + 1}`,
        ``,
        `Unique marker for **${name}** turn ${turn + 1}.`,
        ``,
        "```ts",
        `export const ${name.replaceAll("-", "_")}_turn_${turn} = ${turn};`,
        `export function verify_${turn}(value: number) {`,
        `  return value + ${turn + 1};`,
        `}`,
        "```",
      ].join("\n"),
      streaming: false,
    });
  }

  return {
    id,
    title: `Thread ${name}`,
    modelSelection: MODEL,
    runs,
    items,
  };
}

function mountStylesheet(): Disposable {
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  return {
    [Symbol.dispose]: () => {
      style.remove();
    },
  };
}

describe("ChatSwitchKeepAlive", () => {
  it("preserves workspace DOM, timeline viewport, and scrollTop across utility pages, Settings, and bounded LRU thread switches", async () => {
    await page.viewport(1440, 900);
    const previousThemeId = document.documentElement.dataset.themeId;
    document.documentElement.dataset.themeId = "stardust";
    using _restoreTheme = {
      [Symbol.dispose]: () => {
        if (previousThemeId === undefined) {
          delete document.documentElement.dataset.themeId;
        } else {
          document.documentElement.dataset.themeId = previousThemeId;
        }
      },
    };
    using _locale = testUiLocale("en");
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _styles = mountStylesheet();

    const threadA = buildLongThread("keep-a", 18);
    const threadB = buildLongThread("keep-b", 12);
    const threadC = buildLongThread("keep-c", 8);
    const threadD = buildLongThread("keep-d", 8);

    using _env = installFakeEnvironment([threadA, threadB, threadC, threadD]);
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${threadA.id}`] }),
    );
    await router.load();
    // Renders the real app root + route tree so _chat.tsx keep-alive and SplitWorkbenchHost run end-to-end.
    await using _app = await render(<AppRoot router={router} />, { router: false });

    const keyA = scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: threadA.id });
    const keyB = scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: threadB.id });
    const keyC = scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: threadC.id });
    const keyD = scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: threadD.id });

    // Wait for Thread A timeline to mount and overflow so scrolling is meaningful.
    await expect
      .poll(() => {
        const slot = document.querySelector<HTMLElement>(
          `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyA}"]`,
        );
        const scroll = slot?.querySelector<HTMLElement>(".messages-timeline-scroll") ?? null;
        return scroll !== null && scroll.scrollHeight > scroll.clientHeight + 400;
      })
      .toBe(true);

    const initialWorkspaceRoot = document.querySelector<HTMLElement>("[data-chat-workspace-root]");
    const initialSlotA = document.querySelector<HTMLElement>(
      `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyA}"]`,
    );
    const initialScrollA = initialSlotA?.querySelector<HTMLElement>(".messages-timeline-scroll");
    expect(initialWorkspaceRoot).not.toBeNull();
    expect(initialSlotA).not.toBeNull();
    expect(initialScrollA).not.toBeNull();

    // Release auto-follow first so liveFollowEnabled commits false before scroll writes remembered position.
    const maxScrollA = initialScrollA!.scrollHeight - initialScrollA!.clientHeight;
    const savedScrollTop = Math.max(120, Math.round(maxScrollA - 320));
    await act(async () => {
      initialScrollA!.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
    });
    await act(async () => {
      initialScrollA!.scrollTop = savedScrollTop;
      initialScrollA!.dispatchEvent(new Event("scroll"));
    });
    await expect
      .poll(
        () =>
          document.querySelector('[data-scroll-to-end="true"][data-show="true"]') !== null &&
          readTimelinePosition(keyA)?.atEnd === false,
      )
      .toBe(true);
    const settledScrollTop = Math.round(initialScrollA!.scrollTop);
    expect(settledScrollTop).toBeLessThan(
      initialScrollA!.scrollHeight - initialScrollA!.clientHeight - 100,
    );

    // 1. Utility pages (/overview, /bots, /transfer, /metrics, /mail): lazily mount in the keep-alive
    // pool, park inactive layers without content-visibility: hidden (so Electron's compositor
    // clears -webkit-app-region: drag immediately instead of freezing stale caption rects), defer
    // ChatView quiescing, and preserve both utility & chat DOM nodes across round-trips.
    expect(document.querySelectorAll("[data-keep-alive-utility]")).toHaveLength(0);
    const utilityDomByKey = new Map<string, HTMLElement>();

    const readAppRegion = (element: Element) =>
      window.getComputedStyle(element).getPropertyValue("-webkit-app-region").trim();

    const assertNoHeaderLockedByContentVisibility = () => {
      const headers = document.querySelectorAll<HTMLElement>(
        '[data-liquid-workspace-header], [data-chat-header], [data-slot="split-pane-tabbar"], [data-assistant-sidebar-header], [data-assistant-conversation-header], [data-assistant-delegated-header], .drag-region',
      );
      for (const header of headers) {
        let ancestor: HTMLElement | null = header;
        while (ancestor) {
          expect(ancestor.style.contentVisibility).not.toBe("hidden");
          expect(window.getComputedStyle(ancestor).contentVisibility).not.toBe("hidden");
          ancestor = ancestor.parentElement;
        }
      }
    };

    for (const { path, key } of [
      { path: "/overview", key: "overview" },
      { path: "/board", key: "board" },
      { path: "/bots", key: "bots" },
      { path: "/transfer", key: "transfer" },
      { path: "/metrics", key: "metrics" },
      { path: "/mail", key: "mail" },
    ] as const) {
      await act(() => router.navigate({ href: path }));

      await expect
        .poll(() =>
          document
            .querySelector<HTMLElement>('[data-keep-alive-workbench="hidden"]')
            ?.hasAttribute("inert"),
        )
        .toBe(true);

      assertNoHeaderLockedByContentVisibility();

      const hiddenWorkbench = document.querySelector<HTMLElement>(
        '[data-keep-alive-workbench="hidden"]',
      );
      expect(hiddenWorkbench?.getAttribute("data-keep-alive-hidden")).toBe("true");
      expect(hiddenWorkbench?.getAttribute("aria-hidden")).toBe("true");
      expect(hiddenWorkbench?.style.contentVisibility).not.toBe("hidden");
      expect(hiddenWorkbench?.contains(initialWorkspaceRoot!)).toBe(true);
      for (const dragEl of hiddenWorkbench?.querySelectorAll<HTMLElement>(
        '.drag-region, [class*="app-region"]',
      ) ?? []) {
        expect(readAppRegion(dragEl)).toBe("none");
      }
      for (const hiddenInset of hiddenWorkbench?.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-inset"]',
      ) ?? []) {
        expect(window.getComputedStyle(hiddenInset).zIndex).toBe("auto");
      }

      const activeUtilitySlot = document.querySelector<HTMLElement>(
        `[data-keep-alive-utility="${key}"][data-keep-alive-utility-state="visible"]`,
      );
      expect(activeUtilitySlot).not.toBeNull();
      expect(activeUtilitySlot?.getAttribute("data-keep-alive-hidden")).toBeNull();
      await expect
        .poll(
          () =>
            Array.from(activeUtilitySlot?.querySelectorAll<HTMLElement>(".drag-region") ?? []).some(
              (dragEl) => readAppRegion(dragEl) === "drag",
            ),
          { message: key },
        )
        .toBe(true);
      expect(document.querySelectorAll("[data-keep-alive-utility]").length).toBeLessThanOrEqual(2);
      utilityDomByKey.set(key, activeUtilitySlot!);

      // Deferred quiescing clears parked composer data-testid and parked workbench .drag-region classes after paint.
      await expect
        .poll(() => hiddenWorkbench?.querySelector('[data-testid="composer-editor"]'))
        .toBeNull();
      expect(hiddenWorkbench?.querySelectorAll(".drag-region")).toHaveLength(0);

      await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadA.id}` }));
      await expect
        .poll(() => document.querySelector('[data-keep-alive-workbench="visible"]'))
        .not.toBeNull();

      assertNoHeaderLockedByContentVisibility();

      const visibleWorkbench = document.querySelector<HTMLElement>(
        '[data-keep-alive-workbench="visible"]',
      );
      expect(visibleWorkbench?.getAttribute("data-keep-alive-hidden")).toBeNull();

      const parkedUtilitySlot = document.querySelector<HTMLElement>(
        `[data-keep-alive-utility="${key}"][data-keep-alive-utility-state="hidden"]`,
      );
      expect(parkedUtilitySlot).toBe(utilityDomByKey.get(key));
      expect(parkedUtilitySlot?.getAttribute("data-keep-alive-hidden")).toBe("true");
      expect(parkedUtilitySlot?.hasAttribute("inert")).toBe(true);
      expect(parkedUtilitySlot?.getAttribute("aria-hidden")).toBe("true");
      expect(parkedUtilitySlot?.style.contentVisibility).not.toBe("hidden");
      expect(parkedUtilitySlot?.querySelectorAll(".drag-region")).toHaveLength(0);
      for (const dragEl of parkedUtilitySlot?.querySelectorAll<HTMLElement>(
        '[data-liquid-workspace-header], [data-assistant-sidebar-header], [data-assistant-conversation-header], [data-assistant-delegated-header], [class*="app-region"]',
      ) ?? []) {
        expect(readAppRegion(dragEl)).toBe("none");
      }
      for (const parkedInset of parkedUtilitySlot?.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-inset"]',
      ) ?? []) {
        expect(window.getComputedStyle(parkedInset).zIndex).toBe("auto");
      }

      expect(document.querySelector("[data-chat-workspace-root]")).toBe(initialWorkspaceRoot);
      const restoredScrollA = document.querySelector<HTMLElement>(
        `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyA}"] .messages-timeline-scroll`,
      );
      expect(restoredScrollA).toBe(initialScrollA);
      expect(Math.abs((restoredScrollA?.scrollTop ?? 0) - settledScrollTop)).toBeLessThanOrEqual(2);
    }

    // With the 2-page LRU cap, /metrics & /mail remain retained while older utility pages are evicted.
    // Re-visiting /transfer reuses its retained DOM; re-visiting /overview remounts cleanly and parks across Settings.
    const retainedAfterSweep = Array.from(
      document.querySelectorAll<HTMLElement>("[data-keep-alive-utility]"),
    ).map((node) => node.dataset.keepAliveUtility);
    expect(retainedAfterSweep).toEqual(["metrics", "mail"]);
    expect(document.querySelector('[data-keep-alive-utility="overview"]')).toBeNull();
    expect(document.querySelector('[data-keep-alive-utility="board"]')).toBeNull();
    expect(document.querySelector('[data-keep-alive-utility="bots"]')).toBeNull();
    await act(() => router.navigate({ href: "/transfer" }));
    await expect
      .poll(() =>
        document.querySelector<HTMLElement>(
          '[data-keep-alive-utility="transfer"][data-keep-alive-utility-state="visible"]',
        ),
      )
      .not.toBe(utilityDomByKey.get("transfer"));

    await act(() => router.navigate({ href: "/overview" }));
    let remountedOverview: HTMLElement | null = null;
    await expect
      .poll(() => {
        remountedOverview = document.querySelector<HTMLElement>(
          '[data-keep-alive-utility="overview"][data-keep-alive-utility-state="visible"]',
        );
        return (
          remountedOverview !== null &&
          remountedOverview !== utilityDomByKey.get("overview") &&
          Array.from(remountedOverview.querySelectorAll<HTMLElement>(".drag-region")).some(
            (dragEl) => readAppRegion(dragEl) === "drag",
          )
        );
      })
      .toBe(true);
    const retainedAfterOverview = Array.from(
      document.querySelectorAll<HTMLElement>("[data-keep-alive-utility]"),
    ).map((node) => node.dataset.keepAliveUtility);
    expect(retainedAfterOverview).toEqual(["overview", "transfer"]);
    expect(document.querySelector('[data-keep-alive-utility="metrics"]')).toBeNull();
    expect(document.querySelector('[data-keep-alive-utility="mail"]')).toBeNull();
    assertNoHeaderLockedByContentVisibility();
    for (const parkedSlot of document.querySelectorAll<HTMLElement>(
      '[data-keep-alive-hidden="true"]',
    )) {
      expect(parkedSlot.style.contentVisibility).not.toBe("hidden");
      for (const el of parkedSlot.querySelectorAll<HTMLElement>(
        '.drag-region, [data-liquid-workspace-header], [class*="app-region"]',
      )) {
        expect(readAppRegion(el)).toBe("none");
      }
    }
    await act(() => router.navigate({ href: "/settings/general" }));
    await expect
      .poll(() =>
        document.querySelector<HTMLElement>(
          '[data-keep-alive-utility="overview"][data-keep-alive-utility-state="hidden"]',
        ),
      )
      .toBe(remountedOverview);
    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadA.id}` }));
    await expect
      .poll(() => document.querySelector('[data-keep-alive-workbench="visible"]'))
      .not.toBeNull();

    // 2. Settings page (/settings/general): parks the workspace and keeps scroll without remounting.
    await act(() => router.navigate({ href: "/settings/general" }));
    await expect
      .poll(() => document.querySelector('[data-keep-alive-workbench="hidden"]'))
      .not.toBeNull();
    expect(document.querySelector("[data-chat-workspace-root]")).toBe(initialWorkspaceRoot);

    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadA.id}` }));
    await expect
      .poll(() => document.querySelector('[data-keep-alive-workbench="visible"]'))
      .not.toBeNull();
    expect(document.querySelector("[data-chat-workspace-root]")).toBe(initialWorkspaceRoot);
    expect(Math.abs((initialScrollA?.scrollTop ?? 0) - settledScrollTop)).toBeLessThanOrEqual(2);

    // 3. Thread A -> Thread B: A parks in the timeline pool while B becomes active without leakage.
    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadB.id}` }));
    await expect
      .poll(() => {
        const scrollB = document.querySelector<HTMLElement>(
          `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyB}"] .messages-timeline-scroll`,
        );
        return (
          scrollB !== null &&
          scrollB.scrollHeight > scrollB.clientHeight + 200 &&
          Math.abs(scrollB.scrollHeight - scrollB.clientHeight - scrollB.scrollTop) <= 2 &&
          scrollB.querySelector(".chat-markdown-shiki span") !== null &&
          document.querySelector('[data-scroll-to-end="true"][data-show="true"]') === null &&
          readTimelinePosition(keyB)?.atEnd === true
        );
      })
      .toBe(true);

    const parkedSlotA = document.querySelector<HTMLElement>(
      `[data-timeline-keep-alive="hidden"][data-timeline-keep-alive-key="${keyA}"]`,
    );
    const activeSlotB = document.querySelector<HTMLElement>(
      `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyB}"]`,
    );
    expect(parkedSlotA).toBe(initialSlotA);
    expect(parkedSlotA?.hasAttribute("inert")).toBe(true);
    expect(parkedSlotA?.getAttribute("aria-hidden")).toBe("true");
    expect(activeSlotB?.textContent).toContain("keep-b");
    expect(activeSlotB?.textContent).not.toContain("keep-a");

    // 4. Thread B -> Thread A: instant revisit restores exact DOM node and scrollTop.
    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadA.id}` }));
    await expect
      .poll(() =>
        document.querySelector(
          `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyA}"]`,
        ),
      )
      .toBe(initialSlotA);
    expect(Math.abs((initialScrollA?.scrollTop ?? 0) - settledScrollTop)).toBeLessThanOrEqual(2);

    // 5. Thread C then Thread D: strict LRU cap of 3 evicts B (oldest inactive after A revisit).
    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadC.id}` }));
    await expect
      .poll(() =>
        document.querySelector(
          `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyC}"]`,
        ),
      )
      .not.toBeNull();

    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadD.id}` }));
    await expect
      .poll(() =>
        document.querySelector(
          `[data-timeline-keep-alive="active"][data-timeline-keep-alive-key="${keyD}"]`,
        ),
      )
      .not.toBeNull();

    const mountedKeys = Array.from(
      document.querySelectorAll<HTMLElement>("[data-timeline-keep-alive]"),
    ).map((node) => node.dataset.timelineKeepAliveKey);
    expect(mountedKeys).toHaveLength(3);
    expect(mountedKeys).toEqual([keyA, keyC, keyD]);
    expect(mountedKeys).not.toContain(keyB);
  });
});
