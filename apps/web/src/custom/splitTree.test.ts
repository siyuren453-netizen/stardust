import { describe, expect, it } from "vite-plus/test";

import {
  clampSplitRatio,
  collectSecondaryPaneIds,
  collectSplitPaneIds,
  compareStablePaneIds,
  computeSplitLayoutGeometry,
  countSplitLeaves,
  createPresetTree,
  DEFAULT_SPLIT_RATIO,
  detectSplitLayout,
  dividerToCssPosition,
  dockPaneInTree,
  findAdjacentPaneInDirection,
  findSplitBranch,
  isTopEdgeRect,
  isTopLeftRect,
  isTopRightRect,
  makeSinglePaneTree,
  MAX_SPLIT_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  PRIMARY_PANE_ID,
  promoteSiblingAndRemovePrimary,
  rectToCssInset,
  removeLeafPane,
  replaceLeafPaneId,
  resolveSplitDropZone,
  sanitizeSplitTree,
  splitLeafPane,
  swapLeafPaneIds,
  updateSplitBranchRatio,
  type SplitTreeNode,
} from "./splitTree";

describe("splitTree", () => {
  it("creates and detects all preset layouts and custom topologies", () => {
    const presets = [
      "single",
      "two-col",
      "two-row",
      "three-col",
      "three-pane",
      "grid-2x2",
    ] as const;

    for (const preset of presets) {
      const tree = createPresetTree(preset);
      expect(detectSplitLayout(tree)).toBe(preset);
    }

    expect(countSplitLeaves(createPresetTree("single"))).toBe(1);
    expect(countSplitLeaves(createPresetTree("two-col"))).toBe(2);
    expect(countSplitLeaves(createPresetTree("three-col"))).toBe(3);
    expect(countSplitLeaves(createPresetTree("three-pane"))).toBe(3);
    expect(countSplitLeaves(createPresetTree("grid-2x2"))).toBe(4);

    // Three-col preset divides width evenly into 1/3 each.
    const threeColGeo = computeSplitLayoutGeometry(createPresetTree("three-col"));
    const colWidths = threeColGeo.panes.map((pane) => pane.rect.right - pane.rect.left);
    expect(colWidths[0]).toBeCloseTo(1 / 3, 2);
    expect(colWidths[1]).toBeCloseTo(1 / 3, 2);
    expect(colWidths[2]).toBeCloseTo(1 / 3, 2);

    // Splitting a 2x2 pane creates a 5-pane custom layout.
    const fivePane = splitLeafPane(createPresetTree("grid-2x2"), "pane-3", "horizontal");
    expect(fivePane).not.toBeNull();
    expect(detectSplitLayout(fivePane!.tree)).toBe("custom");
    expect(countSplitLeaves(fivePane!.tree)).toBe(5);
  });

  it("supports arbitrary nested splitting up to MAX_SPLIT_PANES and enforces the cap", () => {
    let tree: SplitTreeNode = makeSinglePaneTree();
    const createdIds: string[] = [];

    for (let step = 0; step < MAX_SPLIT_PANES - 1; step += 1) {
      const targetId = step === 0 ? PRIMARY_PANE_ID : createdIds[step - 1]!;
      const direction = step % 2 === 0 ? "horizontal" : "vertical";
      const result = splitLeafPane(tree, targetId, direction);
      expect(result).not.toBeNull();
      tree = result!.tree;
      createdIds.push(result!.newPaneId);
    }

    expect(countSplitLeaves(tree)).toBe(MAX_SPLIT_PANES);
    expect(collectSplitPaneIds(tree)).toEqual([PRIMARY_PANE_ID, ...createdIds]);

    // Attempting a 7th pane is rejected cleanly.
    expect(splitLeafPane(tree, PRIMARY_PANE_ID, "horizontal")).toBeNull();

    // Total geometry area across all 6 leaves always sums to exactly 1.0.
    const geometry = computeSplitLayoutGeometry(tree);
    expect(geometry.panes).toHaveLength(MAX_SPLIT_PANES);
    expect(geometry.dividers).toHaveLength(MAX_SPLIT_PANES - 1);
    const totalArea = geometry.panes.reduce(
      (sum, pane) => sum + (pane.rect.right - pane.rect.left) * (pane.rect.bottom - pane.rect.top),
      0,
    );
    expect(totalArea).toBeCloseTo(1, 6);
  });

  it("collapses parent split when removing any secondary pane and refuses to remove primary", () => {
    const threePane = createPresetTree("three-pane");
    expect(removeLeafPane(threePane, PRIMARY_PANE_ID)).toBeNull();

    // Closing pane-1 collapses the right vertical branch so pane-2 takes full right half.
    const afterClosePane1 = removeLeafPane(threePane, "pane-1");
    expect(afterClosePane1).not.toBeNull();
    expect(collectSecondaryPaneIds(afterClosePane1!)).toEqual(["pane-2"]);
    expect(detectSplitLayout(afterClosePane1!)).toBe("two-col");

    const geo = computeSplitLayoutGeometry(afterClosePane1!);
    expect(geo.paneById.get("pane-2")?.rect).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 });

    // Closing last secondary pane returns cleanly to single primary leaf.
    const backToSingle = removeLeafPane(afterClosePane1!, "pane-2");
    expect(backToSingle).toEqual(makeSinglePaneTree());
    expect(detectSplitLayout(backToSingle!)).toBe("single");
  });

  it("updates independent split branch ratios with 15%-85% clamping and live overrides", () => {
    const threePane = createPresetTree("three-pane");
    const resizedRoot = updateSplitBranchRatio(threePane, "split-1", 0.35);
    const resizedNested = updateSplitBranchRatio(resizedRoot, "split-2", 0.95);

    expect(findSplitBranch(resizedNested, "split-1")?.ratio).toBe(0.35);
    expect(findSplitBranch(resizedNested, "split-2")?.ratio).toBe(MAX_SPLIT_RATIO);
    expect(clampSplitRatio(0.02)).toBe(MIN_SPLIT_RATIO);
    expect(clampSplitRatio(Number.NaN)).toBe(DEFAULT_SPLIT_RATIO);

    const geo = computeSplitLayoutGeometry(resizedNested, new Map([["split-1", 0.25]]));
    expect(geo.paneById.get(PRIMARY_PANE_ID)?.rect.right).toBeCloseTo(0.25, 5);
    expect(geo.paneById.get("pane-1")?.rect).toEqual({
      left: 0.25,
      top: 0,
      right: 1,
      bottom: MAX_SPLIT_RATIO,
    });
    expect(geo.paneById.get("pane-2")?.rect).toEqual({
      left: 0.25,
      top: MAX_SPLIT_RATIO,
      right: 1,
      bottom: 1,
    });
  });

  it("handles all five drop zones including center swap, four-edge docking, and primary docking", () => {
    const twoCol = createPresetTree("two-col");

    // Drag pane-1 to bottom of primary -> flips two-col into two-row.
    const dockedBottom = dockPaneInTree(twoCol, "pane-1", PRIMARY_PANE_ID, "bottom");
    expect(dockedBottom).not.toBeNull();
    expect(detectSplitLayout(dockedBottom!)).toBe("two-row");

    // Drag pane-1 to left of primary -> puts pane-1 at top-left, primary at top-right.
    const dockedLeft = dockPaneInTree(twoCol, "pane-1", PRIMARY_PANE_ID, "left");
    expect(dockedLeft).not.toBeNull();
    const leftGeo = computeSplitLayoutGeometry(dockedLeft!);
    expect(isTopLeftRect(leftGeo.paneById.get("pane-1")!.rect)).toBe(true);
    expect(isTopRightRect(leftGeo.paneById.get(PRIMARY_PANE_ID)!.rect)).toBe(true);

    // Center drop swaps positions in place.
    const swapped = dockPaneInTree(dockedLeft!, PRIMARY_PANE_ID, "pane-1", "center");
    expect(swapped).not.toBeNull();
    expect(detectSplitLayout(swapped!)).toBe("two-col");

    // Dragging pane-2 in three-pane onto top of primary collapses old right vertical split.
    const threePane = createPresetTree("three-pane");
    const dockedTop = dockPaneInTree(threePane, "pane-2", PRIMARY_PANE_ID, "top");
    expect(dockedTop).not.toBeNull();
    const topGeo = computeSplitLayoutGeometry(dockedTop!);
    expect(topGeo.paneById.get("pane-2")?.rect).toEqual({
      left: 0,
      top: 0,
      right: 0.5,
      bottom: 0.5,
    });
    expect(topGeo.paneById.get(PRIMARY_PANE_ID)?.rect).toEqual({
      left: 0,
      top: 0.5,
      right: 0.5,
      bottom: 1,
    });
    expect(topGeo.paneById.get("pane-1")?.rect).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 });

    // Docking onto self or missing pane is a no-op.
    expect(dockPaneInTree(threePane, "pane-1", "pane-1", "right")).toBeNull();
    expect(swapLeafPaneIds(threePane, "pane-1", "pane-99")).toBeNull();
  });

  it("resolves drop zones accurately across center, edges, and corners", () => {
    expect(resolveSplitDropZone(0.5, 0.5)).toBe("center");
    expect(resolveSplitDropZone(0.3, 0.5)).toBe("center");
    expect(resolveSplitDropZone(0.1, 0.5)).toBe("left");
    expect(resolveSplitDropZone(0.9, 0.5)).toBe("right");
    expect(resolveSplitDropZone(0.5, 0.1)).toBe("top");
    expect(resolveSplitDropZone(0.5, 0.9)).toBe("bottom");
    // Corner picks closest edge.
    expect(resolveSplitDropZone(0.05, 0.2)).toBe("left");
    expect(resolveSplitDropZone(0.2, 0.05)).toBe("top");
  });

  it("navigates spatial focus accurately across multi-pane layouts", () => {
    const grid = computeSplitLayoutGeometry(createPresetTree("grid-2x2"));
    expect(findAdjacentPaneInDirection(grid, PRIMARY_PANE_ID, "right")).toBe("pane-1");
    expect(findAdjacentPaneInDirection(grid, PRIMARY_PANE_ID, "down")).toBe("pane-2");
    expect(findAdjacentPaneInDirection(grid, PRIMARY_PANE_ID, "left")).toBeNull();
    expect(findAdjacentPaneInDirection(grid, PRIMARY_PANE_ID, "up")).toBeNull();
    expect(findAdjacentPaneInDirection(grid, "pane-3", "left")).toBe("pane-2");
    expect(findAdjacentPaneInDirection(grid, "pane-3", "up")).toBe("pane-1");

    const threePane = computeSplitLayoutGeometry(createPresetTree("three-pane"));
    expect(findAdjacentPaneInDirection(threePane, "pane-1", "down")).toBe("pane-2");
    expect(findAdjacentPaneInDirection(threePane, "pane-2", "up")).toBe("pane-1");
    expect(findAdjacentPaneInDirection(threePane, "pane-2", "left")).toBe(PRIMARY_PANE_ID);
  });

  it("formats CSS geometry offsets and sorts stable pane IDs deterministically", () => {
    const geo = computeSplitLayoutGeometry(createPresetTree("two-col"));
    const primaryInset = rectToCssInset(geo.paneById.get(PRIMARY_PANE_ID)!.rect, 4);
    expect(primaryInset.left).toBe("0.0000%");
    expect(primaryInset.right).toBe("calc(50.0000% + 4px)");

    const dividerPos = dividerToCssPosition(geo.dividers[0]!, 8);
    expect(dividerPos.left).toBe("calc(50.0000% - 4px)");
    expect(dividerPos.width).toBe("8px");
    expect(dividerPos.top).toBe("0.0000%");

    // Flush edge-to-edge seams use endInsetPx = 0 so interior T-junction dividers meet cleanly.
    const threePaneGeo = computeSplitLayoutGeometry(createPresetTree("three-pane"));
    const innerDivider = threePaneGeo.dividers.find((d) => d.direction === "vertical")!;
    expect(dividerToCssPosition(innerDivider, 8).left).toBe("calc(50.0000% + 4px)");
    expect(dividerToCssPosition(innerDivider, 8, 0).left).toBe("50.0000%");
    expect(dividerToCssPosition(innerDivider, 8, 0).right).toBe("0.0000%");

    expect(["pane-10", "pane-2", "primary", "pane-1"].sort(compareStablePaneIds)).toEqual([
      "primary",
      "pane-1",
      "pane-2",
      "pane-10",
    ]);
  });

  it("promotes a surviving sibling into primary when closing primary and detects top-edge panes", () => {
    const twoCol = createPresetTree("two-col");
    const promotedFromTwoCol = promoteSiblingAndRemovePrimary(twoCol, "pane-1");
    expect(promotedFromTwoCol).toEqual(makeSinglePaneTree());

    // In three-pane (primary left, pane-1 top-right, pane-2 bottom-right), promoting pane-1
    // collapses primary's slot and preserves the vertical split between primary (was pane-1) and pane-2.
    const threePane = createPresetTree("three-pane");
    const promotedFromThree = promoteSiblingAndRemovePrimary(threePane, "pane-1");
    expect(promotedFromThree).not.toBeNull();
    expect(collectSplitPaneIds(promotedFromThree!)).toEqual([PRIMARY_PANE_ID, "pane-2"]);
    expect(detectSplitLayout(promotedFromThree!)).toBe("two-row");

    // Cannot promote primary itself or a missing pane.
    expect(promoteSiblingAndRemovePrimary(threePane, PRIMARY_PANE_ID)).toBeNull();
    expect(promoteSiblingAndRemovePrimary(threePane, "pane-99")).toBeNull();

    const replaced = replaceLeafPaneId(twoCol, "pane-1", "pane-7");
    expect(collectSecondaryPaneIds(replaced)).toEqual(["pane-7"]);

    const gridGeo = computeSplitLayoutGeometry(createPresetTree("grid-2x2"));
    expect(isTopEdgeRect(gridGeo.paneById.get(PRIMARY_PANE_ID)!.rect)).toBe(true);
    expect(isTopEdgeRect(gridGeo.paneById.get("pane-1")!.rect)).toBe(true);
    expect(isTopEdgeRect(gridGeo.paneById.get("pane-2")!.rect)).toBe(false);
    expect(isTopEdgeRect(gridGeo.paneById.get("pane-3")!.rect)).toBe(false);
  });

  it("sanitizes persisted trees and rejects corrupt payloads", () => {
    expect(sanitizeSplitTree(null)).toBeNull();
    expect(sanitizeSplitTree({ kind: "leaf", paneId: "pane-1" })).toBeNull(); // missing primary
    expect(
      sanitizeSplitTree({
        kind: "split",
        id: "split-1",
        direction: "horizontal",
        ratio: 0.5,
        first: { kind: "leaf", paneId: "primary" },
        second: { kind: "leaf", paneId: "primary" },
      }),
    ).toBeNull(); // duplicate primary

    const repaired = sanitizeSplitTree({
      kind: "split",
      id: "split-1",
      direction: "horizontal",
      ratio: 0.99,
      first: { kind: "leaf", paneId: "primary" },
      second: {
        kind: "split",
        id: "split-1", // duplicate id should be deduplicated
        direction: "vertical",
        ratio: 0.01,
        first: { kind: "leaf", paneId: "pane-1" },
        second: { kind: "leaf", paneId: "pane-2" },
      },
    });
    expect(repaired).not.toBeNull();
    expect(repaired?.kind).toBe("split");
    if (repaired?.kind === "split") {
      expect(repaired.ratio).toBe(MAX_SPLIT_RATIO);
      expect(repaired.second.kind).toBe("split");
      if (repaired.second.kind === "split") {
        expect(repaired.second.id).not.toBe(repaired.id);
        expect(repaired.second.ratio).toBe(MIN_SPLIT_RATIO);
      }
    }
  });
});
