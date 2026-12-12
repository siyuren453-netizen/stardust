import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import type { ThreadFeedEntry } from "../../../lib/threadActivity";
import { renderFeedEntry } from "./FeedRowRenderers";
import type { ThreadFeedEntryRenderProps } from "./types";

vi.mock("expo-haptics", () => ({}));
vi.mock("react-native-reanimated", () => ({}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    accessibilityState,
  }: {
    children: ReactNode;
    accessibilityState: { expanded: boolean };
  }) => <button aria-expanded={accessibilityState.expanded}>{children}</button>,
}));
vi.mock("../../../components/ProviderIcon", () => ({}));
vi.mock("../../../components/ui/AppSymbol", () => ({}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/NeutralStatusMark", () => ({}));
vi.mock("../../../components/ui/RunningStatusRing", () => ({ RunningStatusRing: () => null }));
vi.mock("../../../state/threads", () => ({
  threadEnvironment: { loadEarlierHistory: {} },
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: vi.fn() }));
vi.mock("../CopyTextButton", () => ({}));
vi.mock("../FeedbackRequestCard", () => ({}));
vi.mock("../HtmlRenderWebView", () => ({}));
vi.mock("../LinkRequestCard", () => ({}));
vi.mock("../McpAppWebView", () => ({}));
vi.mock("../SecretRequestCard", () => ({}));
vi.mock("../ThreadGuestShareBar", () => ({}));
vi.mock("../ThreadMarkdownImage", () => ({}));
vi.mock("../thread-context-divider", () => ({}));
vi.mock("../thread-handoff-row", () => ({}));
vi.mock("../thread-subagent-group", () => ({}));
vi.mock("../thread-work-log", () => ({ ThreadDisclosureChevron: () => null }));
vi.mock("../thread-workflow-opening", () => ({}));
vi.mock("../use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));
vi.mock("../worktree-setup-card", () => ({}));
vi.mock("./AssistantMarkdownContent", () => ({}));
vi.mock("./MessageActionButtons", () => ({}));
vi.mock("./MessageAttachments", () => ({}));
vi.mock("./UserMessageRow", () => ({}));
vi.mock("./threadFeedDerivations", () => ({}));

it("renders a collapse button for open live work while hiding approval placeholders", () => {
  const runId = RunId.make("run");
  const entry: Extract<ThreadFeedEntry, { type: "run-fold" }> = {
    type: "run-fold",
    id: "run-fold:run",
    runId,
    createdAt: "2026-12-11T10:00:00.000Z",
    workingSince: "2026-12-11T10:00:00.000Z",
    expanded: true,
    label: "Thinking",
    preview: "Checking the report.",
  };
  const props = {
    environmentId: EnvironmentId.make("env"),
    threadId: ThreadId.make("thread"),
    onToggleTurnFold: vi.fn(),
    themeAppearance: "light",
    iconSubtleColor: "#777",
    workRowSizing: { estimatedRowHeight: 24, textSizeKey: "standard" },
    completedRunSummaryByRunId: new Map(),
  } as unknown as ThreadFeedEntryRenderProps;
  const render = (item: typeof entry, hasPendingApproval = true) =>
    renderToStaticMarkup(renderFeedEntry({ item, index: 0 }, { ...props, hasPendingApproval }));

  expect(render(entry)).toContain('<button aria-expanded="true">');
  expect(render({ ...entry, expanded: false })).toContain('<button aria-expanded="false">');
  const placeholder = { ...entry, expanded: false, livePlaceholder: true } as const;
  expect(render(placeholder)).toBe("");
  expect(render(placeholder, false)).not.toContain("<button");
});
