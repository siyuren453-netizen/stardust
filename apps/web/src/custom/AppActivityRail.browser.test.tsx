import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import type { WebFileTransferBadgeState } from "./webFileTransferManager";

const railMock = vi.hoisted(() => ({
  badge: {
    activeCount: 0,
    progressPercent: null,
    hasError: false,
  } as WebFileTransferBadgeState,
}));

vi.mock("./webFileTransferManager", () => ({
  useWebFileTransferBadge: () => railMock.badge,
}));

vi.mock("./AssistantSidebarEntry", () => ({
  useAssistantSidebarEntryState: () => ({
    environmentId: null,
    hubStatus: {
      groups: [],
      tasks: [],
      byAssistantKey: new Map(),
      tasksByAssistantKey: new Map(),
      runningCount: 0,
      waitingCount: 0,
      errorCount: 0,
      unreadCount: 0,
      delegatedCount: 0,
      badgeKind: "none",
    },
  }),
}));

vi.mock("./QuickPromptsPopover", () => ({
  QuickPromptsPopover: ({ trigger }: { readonly trigger: React.ReactNode }) => <>{trigger}</>,
}));

vi.mock("../components/ui/sidebar", () => ({
  useSidebar: () => ({
    isMobile: false,
    open: true,
    setOpen: vi.fn(),
    toggleSidebar: vi.fn(),
  }),
}));

vi.mock("../components/sidebar/mainAppLocation", () => ({
  useNavigateToMainApp: () => vi.fn(),
}));

vi.mock("../state/server", () => ({
  primaryServerKeybindingsAtom: Atom.make([]),
}));

import { APP_ACTIVITY_RAIL_WIDTH, AppActivityRail } from "./AppActivityRail";

function setupRailBadge(): Disposable {
  railMock.badge = { activeCount: 0, progressPercent: null, hasError: false };
  return {
    [Symbol.dispose]: () => {
      railMock.badge = { activeCount: 0, progressPercent: null, hasError: false };
    },
  };
}

describe("AppActivityRail Glimmer framing and brand lamp", () => {
  it("uses the 48px borderless rail, omits the old left active bar, and lights the brand star only while work is active", async () => {
    using _badge = setupRailBadge();
    await using screen = await render(<AppActivityRail skyState="idle" />, { router: "/" });

    expect(APP_ACTIVITY_RAIL_WIDTH).toBe(48);
    const nav = screen.container.querySelector<HTMLElement>('[data-slot="app-activity-rail"]')!;
    expect(nav.className).toContain("w-12");
    expect(nav.className).not.toContain("border-r");
    expect(screen.container.querySelector("[data-rail-active-indicator]")).toBeNull();

    const conversationButton = screen.container.querySelector<HTMLButtonElement>(
      '[data-rail-item="conversation"]',
    )!;
    expect(conversationButton.getAttribute("aria-current")).toBe("page");

    const brandButton = () =>
      screen.container.querySelector<HTMLButtonElement>(
        '[data-slot="activity-rail-sidebar-toggle"]',
      )!;
    const brandStar = () => brandButton().querySelector<SVGSVGElement>("[data-stardust-mark]")!;

    expect(brandButton().getAttribute("data-rail-brand-state")).toBe("idle");
    expect(brandStar().getAttribute("class")).not.toContain("glimmer-brand-glow");

    await screen.rerender(<AppActivityRail skyState="run" />);
    expect(brandButton().getAttribute("data-rail-brand-state")).toBe("run");
    expect(brandStar().getAttribute("class")).toContain("glimmer-brand-glow");

    await screen.rerender(<AppActivityRail skyState="offline" />);
    expect(brandButton().getAttribute("data-rail-brand-state")).toBe("offline");
    expect(brandStar().getAttribute("class")).not.toContain("glimmer-brand-glow");
  });
});

describe("AppActivityRail file transfer badge", () => {
  it("renders nothing extra when idle, displays count + progress bar while transferring, and shows an error dot on failure", async () => {
    using _badge = setupRailBadge();
    await using screen = await render(<AppActivityRail />, { router: "/" });

    const transferLink = () =>
      screen.container.querySelector<HTMLAnchorElement>('[data-rail-item="transfer"]');
    expect(transferLink()).not.toBeNull();
    expect(screen.container.querySelector("[data-rail-transfer-badge]")).toBeNull();
    expect(screen.container.querySelector("[data-rail-transfer-progress]")).toBeNull();

    // Active transfers with determinate percentage show count badge + bottom progress bar.
    railMock.badge = { activeCount: 2, progressPercent: 64, hasError: false };
    await screen.rerender(<AppActivityRail />);

    const activeBadge = screen.container.querySelector('[data-rail-transfer-badge="active"]');
    const progressTrack = screen.container.querySelector('[data-rail-transfer-progress="64"]');
    expect(activeBadge?.textContent).toBe("2");
    expect(progressTrack).not.toBeNull();
    expect(transferLink()?.getAttribute("aria-label")).toContain("64%");

    // Active transfer without determinate progress shows count badge only.
    railMock.badge = { activeCount: 1, progressPercent: null, hasError: false };
    await screen.rerender(<AppActivityRail />);
    expect(screen.container.querySelector('[data-rail-transfer-badge="active"]')?.textContent).toBe(
      "1",
    );
    expect(screen.container.querySelector("[data-rail-transfer-progress]")).toBeNull();

    // Error with no active transfer shows restrained error indicator dot.
    railMock.badge = { activeCount: 0, progressPercent: null, hasError: true };
    await screen.rerender(<AppActivityRail />);
    expect(screen.container.querySelector('[data-rail-transfer-badge="error"]')).not.toBeNull();
    expect(screen.container.querySelector('[data-rail-transfer-badge="active"]')).toBeNull();
    expect(screen.container.querySelector("[data-rail-transfer-progress]")).toBeNull();
  });
});
