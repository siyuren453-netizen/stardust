import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { RuntimeRequestId } from "@t3tools/contracts";

vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  Platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios" },
  Pressable: (props: {
    testID?: string;
    accessibilityLabel?: string;
    onPress?: () => void;
    disabled?: boolean;
    children?: ReactNode;
    style?: unknown;
  }) => {
    const resolvedStyle =
      typeof props.style === "function" ? props.style({ pressed: false }) : props.style;
    return (
      <button
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        disabled={props.disabled}
        style={resolvedStyle as Record<string, string | number> | undefined}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
  ScrollView: (props: { children?: ReactNode }) => (
    <div data-testid="nested-scroll">{props.children}</div>
  ),
  StyleSheet: { hairlineWidth: 1 },
  View: (props: { testID?: string; children?: ReactNode; style?: unknown }) => (
    <div
      data-testid={props.testID}
      style={props.style as Record<string, string | number> | undefined}
    >
      {props.children}
    </div>
  ),
}));
vi.mock("../../i18n/I18nProvider", () => ({
  useFormattingLocale: () => "en-US",
}));
vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-09T12:00:00.000Z"),
}));
vi.mock("../../custom/codexQuotaPool", () => ({
  isChineseLocale: () => false,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="spinner" />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: {
    testID?: string;
    children?: ReactNode;
    style?: unknown;
    numberOfLines?: number;
  }) => (
    <span
      data-testid={props.testID}
      data-number-of-lines={props.numberOfLines}
      style={
        Array.isArray(props.style)
          ? Object.assign({}, ...props.style)
          : (props.style as Record<string, string | number> | undefined)
      }
    >
      {props.children}
    </span>
  ),
}));
vi.mock("../../components/ui/NeutralStatusMark", () => ({
  NeutralStatusMark: (props: { kind: string }) => (
    <span data-testid={`status-mark-${props.kind}`} />
  ),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));

import { PendingApprovalCard } from "./PendingApprovalCard";

describe("PendingApprovalCard", () => {
  it("shows provider labels in two rows with full text and a separate rejection", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const onRespond = vi.fn();
    try {
      act(() => {
        root.render(
          <PendingApprovalCard
            canOperateThread
            respondingApprovalId={null}
            onRespond={onRespond}
            approval={
              {
                requestId: RuntimeRequestId.make("req-1"),
                requestKind: "command",
                detail: "vp run check:changed",
                reason: "仅校验本次改动的 2 个文件，不改远端也不动线上。",
                createdAt: "2026-12-09T11:39:00.000Z",
                responseCapability: "live",
                options: [
                  { decision: "accept", label: "Approve this command only" },
                  {
                    decision: "acceptForSession",
                    label: "Approve on this machine for the rest of this session",
                  },
                  { decision: "decline", label: "Reject the entire request" },
                ],
              } as never
            }
          />,
        );
      });

      expect(container.querySelector('[data-testid="status-mark-approval"]')).not.toBeNull();
      expect(container.textContent).toContain("vp run check:changed");
      // Description must appear before command box, and relative age must not render.
      const reasonEl = container.querySelector('[data-testid="approval-reason"]');
      const commandEl = container.querySelector('[data-testid="approval-command-box"]');
      expect(reasonEl).not.toBeNull();
      expect(commandEl).not.toBeNull();
      expect(
        reasonEl!.compareDocumentPosition(commandEl!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(container.textContent).not.toContain("21");
      expect(container.textContent).not.toContain("ago");

      const allows = container.querySelector('[data-testid="approval-allow-actions"]')!;
      const declines = container.querySelector('[data-testid="approval-decline-actions"]')!;
      expect(allows.querySelectorAll("button")).toHaveLength(2);
      expect(declines.querySelectorAll("button")).toHaveLength(1);
      expect(allows.textContent).toContain("Approve this command only");
      expect(allows.textContent).toContain("Approve on this machine for the rest of this session");
      expect(declines.textContent).toBe("Reject the entire request");
      expect(container.querySelector("[data-number-of-lines]")).toBeNull();
      expect(container.querySelector('[data-testid="nested-scroll"]')).toBeNull();
      const decline = declines.querySelector("button")!;
      const primary = allows.querySelector<HTMLButtonElement>(
        '[data-testid="approval-btn-accept"]',
      )!;
      expect(primary.style.backgroundColor).toBe("rgb(0, 122, 255)");
      expect(primary.querySelector("span")?.style.color).toBe("rgb(255, 255, 255)");
      expect(decline.style.minHeight).toBe(
        process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "48px" : "44px",
      );
      expect(decline.querySelector("span")?.style.color).toBe("rgb(215, 0, 21)");
      act(() => decline.click());
      expect(onRespond).toHaveBeenCalledWith(RuntimeRequestId.make("req-1"), "decline");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("mounts the approval card and subagents dispatch bar directly above ThreadComposer in ThreadDetailScreen", () => {
    const detailSource = NodeFS.readFileSync(
      NodePath.resolve(__dirname, "./ThreadDetailScreen.tsx"),
      "utf8",
    );
    const subagentsSlotIdx = detailSource.indexOf('testID="thread-subagents-above-composer"');
    const approvalSlotIdx = detailSource.indexOf('testID="thread-approval-above-composer"');
    const composerIdx = detailSource.search(/<ThreadComposer\b/);
    expect(subagentsSlotIdx).toBeGreaterThan(-1);
    expect(approvalSlotIdx).toBeGreaterThan(-1);
    expect(composerIdx).toBeGreaterThan(subagentsSlotIdx);
    expect(composerIdx).toBeGreaterThan(approvalSlotIdx);
  });
});
