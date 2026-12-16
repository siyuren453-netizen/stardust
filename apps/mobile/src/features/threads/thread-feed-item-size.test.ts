import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  STEPS_BUTTON_COVERAGE,
  TURN_FOLD_HEIGHT,
  hasVariableRunFoldContent,
  resolveThreadFeedFixedItemSize,
  resolveThreadFeedOverlayCoverage,
} from "./thread-feed-item-size";

describe("thread-feed-item-size", () => {
  it("keeps collapsed single-line run folds fixed height and measures expanded, loading, or error folds dynamically", () => {
    expect(TURN_FOLD_HEIGHT).toBe(34);
    expect(resolveThreadFeedFixedItemSize("run-fold")).toBe(TURN_FOLD_HEIGHT);
    expect(resolveThreadFeedFixedItemSize("run-fold", { hasVariableContent: false })).toBe(
      TURN_FOLD_HEIGHT,
    );
    expect(
      resolveThreadFeedFixedItemSize("run-fold", { hasVariableContent: true }),
    ).toBeUndefined();
    expect(
      resolveThreadFeedFixedItemSize("work-toggle", { hasVariableContent: true }),
    ).toBeUndefined();
  });

  it("treats collapsed single-line folds as fixed height and expanded, loading, or error folds as variable", () => {
    expect(hasVariableRunFoldContent({ expanded: false, preview: "正在整理结果" })).toBe(false);
    expect(
      hasVariableRunFoldContent({
        expanded: false,
        preview: undefined,
        workingSince: "2026-12-08T01:00:00Z",
      }),
    ).toBe(false);
    expect(hasVariableRunFoldContent({ expanded: false, preview: undefined })).toBe(false);
    expect(hasVariableRunFoldContent({ expanded: true, preview: "正在整理结果" })).toBe(true);
    expect(hasVariableRunFoldContent({ expanded: true, deferredWorkItemIds: ["anchor-1"] })).toBe(
      true,
    );
    expect(hasVariableRunFoldContent({ expanded: false }, { loading: true })).toBe(true);
    expect(hasVariableRunFoldContent({ expanded: false }, { hasError: true })).toBe(true);
  });

  it("reserves bottom feed clearance whenever either the floating status pill or steps pill is visible", () => {
    expect(
      resolveThreadFeedOverlayCoverage({
        showFloatingStatus: true,
        floatingStatusCoverage: 48.5,
        showStepsButton: false,
      }),
    ).toBe(48.5);
    expect(
      resolveThreadFeedOverlayCoverage({
        showFloatingStatus: false,
        floatingStatusCoverage: 48.5,
        showStepsButton: true,
      }),
    ).toBe(STEPS_BUTTON_COVERAGE);
    expect(
      resolveThreadFeedOverlayCoverage({
        showFloatingStatus: false,
        floatingStatusCoverage: 48.5,
        showStepsButton: false,
      }),
    ).toBe(0);
  });

  it("guards ThreadFeed and ThreadDetailScreen against fixed-size fold overflow and floating steps overlap", () => {
    const feedDir = NodePath.resolve(import.meta.dirname, "./feed");
    const feedSource = [
      NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, "./ThreadFeed.tsx"), "utf8"),
      ...NodeFS.readdirSync(feedDir)
        .filter((file) => /\.tsx?$/.test(file))
        .sort()
        .map((file) => NodeFS.readFileSync(NodePath.join(feedDir, file), "utf8")),
    ].join("\n");
    expect(feedSource).toContain("hasVariableContent: hasVariableRunFoldContent(entry)");
    expect(feedSource).toContain('return "run-fold:variable"');
    expect(feedSource).toContain("hasQuestionAnswer(activity.workEntry.questionAnswer!)");
    expect(feedSource).toContain("usePacedStreamingText(");
    expect(feedSource).not.toContain("#E7E7EE");
    expect(feedSource).not.toContain("#0A84FF");
    expect(feedSource).not.toContain("#38BDF8");

    const detailSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./ThreadDetailScreen.tsx"),
      "utf8",
    );
    expect(detailSource).toContain("resolveThreadFeedOverlayCoverage({");
    expect(detailSource).toContain("Math.max(FEED_END_GAP, floatingCoverageTarget)");
    expect(detailSource).toContain("inlineTrailingAccessory={");
    expect(detailSource).toMatch(/inlineTrailingAccessory=\{\s*<ContextUsagePill\s+inlineComposer/);
    expect(detailSource).not.toContain("stepsButtonAnimatedStyle");
  });
  it("clears the top bar in both placeholders and lets iOS dismiss the keyboard interactively", () => {
    const feed = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./ThreadFeed.tsx"),
      "utf8",
    );
    expect(feed.match(/<ThreadFeedPlaceholder\b[^>]*?topInset=\{anchorTopInset\}/gs)).toHaveLength(
      2,
    );
    expect(feed).toMatch(/const anchorTopInset = baseTopInset \+ extraTopOverlayInset/);
    expect(feed).toContain('keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}');
  });

  it("scopes the summary to the last completed run and keeps reply actions visible with a summary", () => {
    const read = (name: string) =>
      NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, name), "utf8");
    const detail = read("ThreadDetailScreen.tsx");
    expect(detail).not.toContain("gitWorkingTree");
    expect(detail).toMatch(
      /run.status === "completed" && \(latest === null \|\| run.ordinal > latest.ordinal\)/,
    );
    expect(detail).toContain("summary.runId === completedRun.id");
    expect(detail).toContain("item.runId !== completedRun.id");
    const feedDir = NodePath.resolve(import.meta.dirname, "./feed");
    const feed = [
      read("ThreadFeed.tsx"),
      ...NodeFS.readdirSync(feedDir)
        .filter((file) => /\.tsx?$/.test(file))
        .sort()
        .map((file) => NodeFS.readFileSync(NodePath.join(feedDir, file), "utf8")),
    ].join("\n");
    expect(feed).not.toMatch(/hasChangesSummaryCard|hideDuplicateFooterForChangesCard/);
    const replyFooter = feed.slice(feed.indexOf("{showAssistantMeta ? ("));
    expect(replyFooter).toContain("<ReplyActions");
    expect(feed).toMatch(/<AssistantShareButton[\s\S]+<AssistantRetryButton/);
    expect(feed).toContain("<AssistantForkMenu");
  });
});
