import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  STEPS_BUTTON_COVERAGE,
  hasVariableRunFoldContent,
  resolveThreadFeedFixedItemSize,
  resolveThreadFeedOverlayCoverage,
} from "./thread-feed-item-size";

describe("thread-feed-item-size", () => {
  it("keeps single-line run folds fixed height but lets preview or loading folds measure dynamically", () => {
    expect(resolveThreadFeedFixedItemSize("run-fold")).toBe(42);
    expect(resolveThreadFeedFixedItemSize("run-fold", { hasVariableContent: false })).toBe(42);
    expect(
      resolveThreadFeedFixedItemSize("run-fold", { hasVariableContent: true }),
    ).toBeUndefined();
    expect(
      resolveThreadFeedFixedItemSize("work-toggle", { hasVariableContent: true }),
    ).toBeUndefined();
  });

  it("detects variable height on live, collapsed preview, and expanded deferred-loading folds", () => {
    expect(hasVariableRunFoldContent({ expanded: false, preview: "正在整理结果" })).toBe(true);
    expect(
      hasVariableRunFoldContent({
        expanded: false,
        preview: undefined,
        workingSince: "2026-12-08T01:00:00Z",
      }),
    ).toBe(true);
    expect(hasVariableRunFoldContent({ expanded: false, preview: undefined })).toBe(false);
    expect(hasVariableRunFoldContent({ expanded: true, preview: "正在整理结果" })).toBe(false);
    expect(hasVariableRunFoldContent({ expanded: true, deferredWorkItemIds: ["anchor-1"] })).toBe(
      true,
    );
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
    const feedSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./ThreadFeed.tsx"),
      "utf8",
    );
    expect(feedSource).toContain("hasVariableContent: hasVariableRunFoldContent(entry)");
    expect(feedSource).toContain('return "run-fold:variable"');
    expect(feedSource).toContain("hasQuestionAnswer(activity.workEntry.questionAnswer!)");
    expect(feedSource).toContain("usePacedStreamingText(");

    const detailSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./ThreadDetailScreen.tsx"),
      "utf8",
    );
    expect(detailSource).toContain("resolveThreadFeedOverlayCoverage({");
    expect(detailSource).toContain("Math.max(FEED_END_GAP, floatingCoverageTarget)");
    expect(detailSource).toContain("inlineTrailingAccessory={");
    expect(detailSource).toContain("compactRail");
    expect(detailSource).not.toContain("stepsButtonAnimatedStyle");
  });
});
