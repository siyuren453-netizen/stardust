import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { RuntimeRequestId } from "@t3tools/contracts";

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("react-native", () => ({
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
  ScrollView: (props: { children?: ReactNode }) => <div>{props.children}</div>,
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
  AppText: (props: { testID?: string; children?: ReactNode; style?: unknown }) => (
    <span
      data-testid={props.testID}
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
  it("renders exclamation circle, horizontal [Decline, Allow for session, Run once] buttons with gray-bg red-text Decline and Glimmer Blue primary", () => {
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
                  { decision: "accept", label: "Run once" },
                  { decision: "acceptForSession", label: "Allow for session" },
                  { decision: "decline", label: "Decline" },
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

      const buttons = Array.from(container.querySelectorAll("button"));
      expect(buttons.map((b) => b.getAttribute("data-testid"))).toEqual([
        "approval-btn-decline",
        "approval-btn-acceptForSession",
        "approval-btn-accept",
      ]);

      // Decline: gray bg (#EAECEF) + red text (#C22727)
      const declineBtn = buttons[0]!;
      expect(declineBtn.style.backgroundColor).toBe("rgb(234, 236, 239)");
      const declineSpan = declineBtn.querySelector("span")!;
      expect(declineSpan.style.color).toBe("rgb(194, 39, 39)");

      // Primary Run once: Glimmer Blue (#0071E3)
      const acceptBtn = buttons[2]!;
      expect(acceptBtn.style.backgroundColor).toBe("rgb(0, 113, 227)");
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
    const composerIdx = detailSource.indexOf("<ThreadComposer");
    expect(subagentsSlotIdx).toBeGreaterThan(-1);
    expect(approvalSlotIdx).toBeGreaterThan(-1);
    expect(composerIdx).toBeGreaterThan(subagentsSlotIdx);
    expect(composerIdx).toBeGreaterThan(approvalSlotIdx);
  });
});
