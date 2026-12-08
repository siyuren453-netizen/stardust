import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { hasVariableRunFoldContent, resolveThreadFeedFixedItemSize } from "./thread-feed-item-size";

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

  it("detects variable height on collapsed preview folds and expanded deferred-loading folds", () => {
    expect(hasVariableRunFoldContent({ expanded: false, preview: "正在整理结果" })).toBe(true);
    expect(hasVariableRunFoldContent({ expanded: false, preview: undefined })).toBe(false);
    expect(hasVariableRunFoldContent({ expanded: true, preview: "正在整理结果" })).toBe(false);
    expect(hasVariableRunFoldContent({ expanded: true, deferredWorkItemIds: ["anchor-1"] })).toBe(
      true,
    );
  });

  it("guards ThreadFeed against passing fixed heights to variable-content run folds", () => {
    const feedSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./ThreadFeed.tsx"),
      "utf8",
    );
    expect(feedSource).toContain("hasVariableContent: hasVariableRunFoldContent(entry)");
    expect(feedSource).toContain('return "run-fold:variable"');
  });
});
