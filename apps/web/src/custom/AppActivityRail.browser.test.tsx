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

import { AppActivityRail } from "./AppActivityRail";

function setupRailBadge(): Disposable {
  railMock.badge = { activeCount: 0, progressPercent: null, hasError: false };
  return {
    [Symbol.dispose]: () => {
      railMock.badge = { activeCount: 0, progressPercent: null, hasError: false };
    },
  };
}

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
