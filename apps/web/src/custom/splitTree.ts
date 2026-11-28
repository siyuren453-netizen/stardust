export const PRIMARY_PANE_ID = "primary" as const;
export const MAX_SPLIT_PANES = 6;
export const MIN_SPLIT_RATIO = 0.15;
export const MAX_SPLIT_RATIO = 0.85;
export const DEFAULT_SPLIT_RATIO = 0.5;
export const SPLIT_DROP_EDGE_THRESHOLD = 0.24;

export type SplitDirection = "horizontal" | "vertical";
export type SplitDropZone = "center" | "left" | "right" | "top" | "bottom";
export type SplitFocusDirection = "left" | "right" | "up" | "down";

export type SplitPresetLayout =
  | "single"
  | "two-col"
  | "two-row"
  | "three-col"
  | "three-pane"
  | "grid-2x2";

export type SplitWorkbenchLayout = SplitPresetLayout | "custom";

export interface SplitLeafNode {
  readonly kind: "leaf";
  readonly paneId: string;
}

export interface SplitBranchNode {
  readonly kind: "split";
  readonly id: string;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly first: SplitTreeNode;
  readonly second: SplitTreeNode;
}

export type SplitTreeNode = SplitLeafNode | SplitBranchNode;

export interface SplitPaneRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface SplitPaneGeometry {
  readonly paneId: string;
  readonly rect: SplitPaneRect;
  readonly isPrimary: boolean;
  readonly index: number;
}

export interface SplitDividerGeometry {
  readonly splitId: string;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly branchRect: SplitPaneRect;
  readonly linePos: number;
  readonly start: number;
  readonly end: number;
}

export interface SplitLayoutGeometry {
  readonly panes: readonly SplitPaneGeometry[];
  readonly paneById: ReadonlyMap<string, SplitPaneGeometry>;
  readonly dividers: readonly SplitDividerGeometry[];
}

const GEOMETRY_EPSILON = 1e-6;
const SECONDARY_PANE_ID_RE = /^pane-([1-9]\d*)$/;
const SPLIT_BRANCH_ID_RE = /^split-([1-9]\d*)$/;

export function clampSplitRatio(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_SPLIT_RATIO;
  }
  const clamped = Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, raw));
  return Math.round(clamped * 1000) / 1000;
}

export function makeLeafNode(paneId: string): SplitLeafNode {
  return Object.freeze({ kind: "leaf", paneId });
}

export function makeSinglePaneTree(): SplitLeafNode {
  return makeLeafNode(PRIMARY_PANE_ID);
}

export function makeBranchNode(
  id: string,
  direction: SplitDirection,
  ratio: number,
  first: SplitTreeNode,
  second: SplitTreeNode,
): SplitBranchNode {
  return Object.freeze({
    kind: "split",
    id,
    direction,
    ratio: clampSplitRatio(ratio),
    first,
    second,
  });
}

export function collectSplitPaneIds(tree: SplitTreeNode): readonly string[] {
  const result: string[] = [];
  const visit = (node: SplitTreeNode): void => {
    if (node.kind === "leaf") {
      result.push(node.paneId);
      return;
    }
    visit(node.first);
    visit(node.second);
  };
  visit(tree);
  return result;
}

export function collectSecondaryPaneIds(tree: SplitTreeNode): readonly string[] {
  return collectSplitPaneIds(tree).filter((id) => id !== PRIMARY_PANE_ID);
}

export function countSplitLeaves(tree: SplitTreeNode): number {
  if (tree.kind === "leaf") return 1;
  return countSplitLeaves(tree.first) + countSplitLeaves(tree.second);
}

export function hasSplitPane(tree: SplitTreeNode, paneId: string): boolean {
  if (tree.kind === "leaf") return tree.paneId === paneId;
  return hasSplitPane(tree.first, paneId) || hasSplitPane(tree.second, paneId);
}

export function findSplitBranch(tree: SplitTreeNode, splitId: string): SplitBranchNode | null {
  if (tree.kind === "leaf") return null;
  if (tree.id === splitId) return tree;
  return findSplitBranch(tree.first, splitId) ?? findSplitBranch(tree.second, splitId);
}

export function compareStablePaneIds(left: string, right: string): number {
  if (left === right) return 0;
  if (left === PRIMARY_PANE_ID) return -1;
  if (right === PRIMARY_PANE_ID) return 1;
  const leftMatch = SECONDARY_PANE_ID_RE.exec(left);
  const rightMatch = SECONDARY_PANE_ID_RE.exec(right);
  if (leftMatch && rightMatch) {
    return Number(leftMatch[1]) - Number(rightMatch[1]);
  }
  return left.localeCompare(right);
}

export function allocateNextSecondaryPaneId(
  tree: SplitTreeNode,
  reservedIds?: ReadonlySet<string>,
): string {
  const used = new Set(collectSplitPaneIds(tree));
  if (reservedIds) {
    for (const id of reservedIds) {
      used.add(id);
    }
  }
  let candidate = 1;
  while (used.has(`pane-${candidate}`)) {
    candidate += 1;
  }
  return `pane-${candidate}`;
}

export function allocateNextSplitId(tree: SplitTreeNode): string {
  let maxId = 0;
  const used = new Set<string>();
  const visit = (node: SplitTreeNode): void => {
    if (node.kind === "leaf") return;
    used.add(node.id);
    const match = SPLIT_BRANCH_ID_RE.exec(node.id);
    if (match) {
      maxId = Math.max(maxId, Number(match[1]));
    }
    visit(node.first);
    visit(node.second);
  };
  visit(tree);
  let next = maxId + 1;
  while (used.has(`split-${next}`)) {
    next += 1;
  }
  return `split-${next}`;
}

export function createPresetTree(
  layout: SplitPresetLayout,
  options?: {
    readonly colRatio?: number;
    readonly rowRatio?: number;
    readonly secondaryIds?: readonly string[];
  },
): SplitTreeNode {
  const colRatio = clampSplitRatio(options?.colRatio ?? DEFAULT_SPLIT_RATIO);
  const rowRatio = clampSplitRatio(options?.rowRatio ?? DEFAULT_SPLIT_RATIO);
  const idAt = (index: number): string => options?.secondaryIds?.[index] ?? `pane-${index + 1}`;

  switch (layout) {
    case "single":
      return makeSinglePaneTree();
    case "two-col":
      return makeBranchNode(
        "split-1",
        "horizontal",
        colRatio,
        makeLeafNode(PRIMARY_PANE_ID),
        makeLeafNode(idAt(0)),
      );
    case "two-row":
      return makeBranchNode(
        "split-1",
        "vertical",
        rowRatio,
        makeLeafNode(PRIMARY_PANE_ID),
        makeLeafNode(idAt(0)),
      );
    case "three-col":
      return makeBranchNode(
        "split-1",
        "horizontal",
        options?.colRatio !== undefined ? colRatio : 1 / 3,
        makeLeafNode(PRIMARY_PANE_ID),
        makeBranchNode(
          "split-2",
          "horizontal",
          DEFAULT_SPLIT_RATIO,
          makeLeafNode(idAt(0)),
          makeLeafNode(idAt(1)),
        ),
      );
    case "three-pane":
      return makeBranchNode(
        "split-1",
        "horizontal",
        colRatio,
        makeLeafNode(PRIMARY_PANE_ID),
        makeBranchNode(
          "split-2",
          "vertical",
          rowRatio,
          makeLeafNode(idAt(0)),
          makeLeafNode(idAt(1)),
        ),
      );
    case "grid-2x2":
      return makeBranchNode(
        "split-1",
        "vertical",
        rowRatio,
        makeBranchNode(
          "split-2",
          "horizontal",
          colRatio,
          makeLeafNode(PRIMARY_PANE_ID),
          makeLeafNode(idAt(0)),
        ),
        makeBranchNode(
          "split-3",
          "horizontal",
          colRatio,
          makeLeafNode(idAt(1)),
          makeLeafNode(idAt(2)),
        ),
      );
  }
}

export function detectSplitLayout(tree: SplitTreeNode): SplitWorkbenchLayout {
  if (tree.kind === "leaf") {
    return "single";
  }

  const leafCount = countSplitLeaves(tree);
  if (leafCount === 2) {
    if (tree.first.kind === "leaf" && tree.first.paneId === PRIMARY_PANE_ID) {
      return tree.direction === "horizontal" ? "two-col" : "two-row";
    }
    return "custom";
  }

  if (leafCount === 3 && tree.direction === "horizontal") {
    if (
      tree.first.kind === "leaf" &&
      tree.first.paneId === PRIMARY_PANE_ID &&
      tree.second.kind === "split" &&
      tree.second.first.kind === "leaf" &&
      tree.second.second.kind === "leaf"
    ) {
      return tree.second.direction === "horizontal" ? "three-col" : "three-pane";
    }
    if (
      tree.first.kind === "split" &&
      tree.first.direction === "horizontal" &&
      tree.first.first.kind === "leaf" &&
      tree.first.first.paneId === PRIMARY_PANE_ID &&
      tree.first.second.kind === "leaf" &&
      tree.second.kind === "leaf"
    ) {
      return "three-col";
    }
    return "custom";
  }

  if (
    leafCount === 4 &&
    tree.direction === "vertical" &&
    tree.first.kind === "split" &&
    tree.second.kind === "split" &&
    tree.first.direction === "horizontal" &&
    tree.second.direction === "horizontal" &&
    tree.first.first.kind === "leaf" &&
    tree.first.first.paneId === PRIMARY_PANE_ID &&
    tree.first.second.kind === "leaf" &&
    tree.second.first.kind === "leaf" &&
    tree.second.second.kind === "leaf"
  ) {
    return "grid-2x2";
  }

  return "custom";
}

function sanitizePaneId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === PRIMARY_PANE_ID) return PRIMARY_PANE_ID;
  if (SECONDARY_PANE_ID_RE.test(trimmed)) return trimmed;
  return null;
}

export function sanitizeSplitTree(raw: unknown): SplitTreeNode | null {
  const seenPaneIds = new Set<string>();
  const seenSplitIds = new Set<string>();
  let generatedSplitIndex = 1;

  const nextSplitId = (preferred: unknown): string => {
    if (
      typeof preferred === "string" &&
      preferred.trim().length > 0 &&
      !seenSplitIds.has(preferred.trim())
    ) {
      const id = preferred.trim();
      seenSplitIds.add(id);
      return id;
    }
    while (seenSplitIds.has(`split-${generatedSplitIndex}`)) {
      generatedSplitIndex += 1;
    }
    const id = `split-${generatedSplitIndex}`;
    seenSplitIds.add(id);
    return id;
  };

  const parseNode = (candidate: unknown, depth: number): SplitTreeNode | null => {
    if (
      depth > 16 ||
      typeof candidate !== "object" ||
      candidate === null ||
      Array.isArray(candidate)
    ) {
      return null;
    }
    const record = candidate as Record<string, unknown>;
    if (record.kind === "leaf") {
      const paneId = sanitizePaneId(record.paneId);
      if (paneId === null || seenPaneIds.has(paneId)) {
        return null;
      }
      seenPaneIds.add(paneId);
      return makeLeafNode(paneId);
    }
    if (record.kind === "split") {
      const direction = record.direction;
      if (direction !== "horizontal" && direction !== "vertical") {
        return null;
      }
      const id = nextSplitId(record.id);
      const first = parseNode(record.first, depth + 1);
      const second = parseNode(record.second, depth + 1);
      if (first === null || second === null) {
        return null;
      }
      return makeBranchNode(id, direction, clampSplitRatio(record.ratio), first, second);
    }
    return null;
  };

  const parsed = parseNode(raw, 0);
  if (parsed === null) return null;
  if (!seenPaneIds.has(PRIMARY_PANE_ID)) return null;
  if (seenPaneIds.size < 1 || seenPaneIds.size > MAX_SPLIT_PANES) return null;
  return parsed;
}

export function splitLeafPane(
  tree: SplitTreeNode,
  targetPaneId: string,
  direction: SplitDirection,
  explicitNewPaneId?: string,
  position: "before" | "after" = "after",
): { readonly tree: SplitTreeNode; readonly newPaneId: string; readonly splitId: string } | null {
  if (countSplitLeaves(tree) >= MAX_SPLIT_PANES) {
    return null;
  }
  if (!hasSplitPane(tree, targetPaneId)) {
    return null;
  }
  const newPaneId = explicitNewPaneId ?? allocateNextSecondaryPaneId(tree);
  if (newPaneId === PRIMARY_PANE_ID || hasSplitPane(tree, newPaneId)) {
    return null;
  }
  const splitId = allocateNextSplitId(tree);

  const replace = (node: SplitTreeNode): SplitTreeNode => {
    if (node.kind === "leaf") {
      if (node.paneId !== targetPaneId) return node;
      const newLeaf = makeLeafNode(newPaneId);
      return position === "before"
        ? makeBranchNode(splitId, direction, DEFAULT_SPLIT_RATIO, newLeaf, node)
        : makeBranchNode(splitId, direction, DEFAULT_SPLIT_RATIO, node, newLeaf);
    }
    const nextFirst = replace(node.first);
    const nextSecond = replace(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return makeBranchNode(node.id, node.direction, node.ratio, nextFirst, nextSecond);
  };

  return {
    tree: replace(tree),
    newPaneId,
    splitId,
  };
}

function removeAnyLeafNode(tree: SplitTreeNode, paneId: string): SplitTreeNode | null {
  if (tree.kind === "leaf") {
    return tree.paneId === paneId ? null : tree;
  }
  if (tree.first.kind === "leaf" && tree.first.paneId === paneId) {
    return tree.second;
  }
  if (tree.second.kind === "leaf" && tree.second.paneId === paneId) {
    return tree.first;
  }
  const nextFirst = removeAnyLeafNode(tree.first, paneId);
  if (nextFirst !== tree.first) {
    if (nextFirst === null) return tree.second;
    return makeBranchNode(tree.id, tree.direction, tree.ratio, nextFirst, tree.second);
  }
  const nextSecond = removeAnyLeafNode(tree.second, paneId);
  if (nextSecond !== tree.second) {
    if (nextSecond === null) return tree.first;
    return makeBranchNode(tree.id, tree.direction, tree.ratio, tree.first, nextSecond);
  }
  return tree;
}

export function removeLeafPane(tree: SplitTreeNode, paneId: string): SplitTreeNode | null {
  if (paneId === PRIMARY_PANE_ID || !hasSplitPane(tree, paneId)) {
    return null;
  }
  const next = removeAnyLeafNode(tree, paneId);
  if (next === null || !hasSplitPane(next, PRIMARY_PANE_ID)) {
    return null;
  }
  return next;
}

export function replaceLeafPaneId(
  tree: SplitTreeNode,
  fromPaneId: string,
  toPaneId: string,
): SplitTreeNode {
  if (fromPaneId === toPaneId) return tree;
  const visit = (node: SplitTreeNode): SplitTreeNode => {
    if (node.kind === "leaf") {
      return node.paneId === fromPaneId ? makeLeafNode(toPaneId) : node;
    }
    const nextFirst = visit(node.first);
    const nextSecond = visit(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return makeBranchNode(node.id, node.direction, node.ratio, nextFirst, nextSecond);
  };
  return visit(tree);
}

/**
 * Removes PRIMARY_PANE_ID from a multi-pane tree and promotes one surviving sibling
 * pane into PRIMARY_PANE_ID in place, preserving the geometry of every remaining pane.
 */
export function promoteSiblingAndRemovePrimary(
  tree: SplitTreeNode,
  promotedPaneId: string,
): SplitTreeNode | null {
  if (
    promotedPaneId === PRIMARY_PANE_ID ||
    !hasSplitPane(tree, PRIMARY_PANE_ID) ||
    !hasSplitPane(tree, promotedPaneId)
  ) {
    return null;
  }
  const withoutPrimary = removeAnyLeafNode(tree, PRIMARY_PANE_ID);
  if (withoutPrimary === null || !hasSplitPane(withoutPrimary, promotedPaneId)) {
    return null;
  }
  return replaceLeafPaneId(withoutPrimary, promotedPaneId, PRIMARY_PANE_ID);
}

export function updateSplitBranchRatio(
  tree: SplitTreeNode,
  splitId: string,
  ratio: number,
): SplitTreeNode {
  const clamped = clampSplitRatio(ratio);
  const visit = (node: SplitTreeNode): SplitTreeNode => {
    if (node.kind === "leaf") return node;
    if (node.id === splitId) {
      if (node.ratio === clamped) return node;
      return makeBranchNode(node.id, node.direction, clamped, node.first, node.second);
    }
    const nextFirst = visit(node.first);
    const nextSecond = visit(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return makeBranchNode(node.id, node.direction, node.ratio, nextFirst, nextSecond);
  };
  return visit(tree);
}

function findFirstRatioForDirection(tree: SplitTreeNode, direction: SplitDirection): number | null {
  if (tree.kind === "leaf") return null;
  if (tree.direction === direction) return tree.ratio;
  return (
    findFirstRatioForDirection(tree.first, direction) ??
    findFirstRatioForDirection(tree.second, direction)
  );
}

export function extractAxisPercents(
  tree: SplitTreeNode,
  fallback: { readonly columns: number; readonly rows: number } = { columns: 50, rows: 50 },
): { readonly columns: number; readonly rows: number } {
  const colRatio = findFirstRatioForDirection(tree, "horizontal");
  const rowRatio = findFirstRatioForDirection(tree, "vertical");
  return Object.freeze({
    columns: colRatio !== null ? Math.round(colRatio * 100) : fallback.columns,
    rows: rowRatio !== null ? Math.round(rowRatio * 100) : fallback.rows,
  });
}

export function swapLeafPaneIds(
  tree: SplitTreeNode,
  paneIdA: string,
  paneIdB: string,
): SplitTreeNode | null {
  if (paneIdA === paneIdB || !hasSplitPane(tree, paneIdA) || !hasSplitPane(tree, paneIdB)) {
    return null;
  }
  const visit = (node: SplitTreeNode): SplitTreeNode => {
    if (node.kind === "leaf") {
      if (node.paneId === paneIdA) return makeLeafNode(paneIdB);
      if (node.paneId === paneIdB) return makeLeafNode(paneIdA);
      return node;
    }
    const nextFirst = visit(node.first);
    const nextSecond = visit(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return makeBranchNode(node.id, node.direction, node.ratio, nextFirst, nextSecond);
  };
  return visit(tree);
}

export function dockPaneInTree(
  tree: SplitTreeNode,
  sourcePaneId: string,
  targetPaneId: string,
  zone: SplitDropZone,
): SplitTreeNode | null {
  if (
    sourcePaneId === targetPaneId ||
    !hasSplitPane(tree, sourcePaneId) ||
    !hasSplitPane(tree, targetPaneId)
  ) {
    return null;
  }

  if (zone === "center") {
    return swapLeafPaneIds(tree, sourcePaneId, targetPaneId);
  }

  const withoutSource = removeAnyLeafNode(tree, sourcePaneId);
  if (withoutSource === null || !hasSplitPane(withoutSource, targetPaneId)) {
    return null;
  }

  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const position: "before" | "after" = zone === "left" || zone === "top" ? "before" : "after";
  const splitId = allocateNextSplitId(withoutSource);
  const sourceLeaf = makeLeafNode(sourcePaneId);

  const insert = (node: SplitTreeNode): SplitTreeNode => {
    if (node.kind === "leaf") {
      if (node.paneId !== targetPaneId) return node;
      return position === "before"
        ? makeBranchNode(splitId, direction, DEFAULT_SPLIT_RATIO, sourceLeaf, node)
        : makeBranchNode(splitId, direction, DEFAULT_SPLIT_RATIO, node, sourceLeaf);
    }
    const nextFirst = insert(node.first);
    const nextSecond = insert(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return makeBranchNode(node.id, node.direction, node.ratio, nextFirst, nextSecond);
  };

  const next = insert(withoutSource);
  return hasSplitPane(next, PRIMARY_PANE_ID) ? next : null;
}

export function computeSplitLayoutGeometry(
  tree: SplitTreeNode,
  ratioOverrides?: ReadonlyMap<string, number>,
): SplitLayoutGeometry {
  const panes: SplitPaneGeometry[] = [];
  const dividers: SplitDividerGeometry[] = [];

  const visit = (node: SplitTreeNode, rect: SplitPaneRect): void => {
    if (node.kind === "leaf") {
      panes.push(
        Object.freeze({
          paneId: node.paneId,
          rect: Object.freeze(rect),
          isPrimary: node.paneId === PRIMARY_PANE_ID,
          index: panes.length,
        }),
      );
      return;
    }

    const ratio = clampSplitRatio(ratioOverrides?.get(node.id) ?? node.ratio);
    if (node.direction === "horizontal") {
      const splitX = rect.left + (rect.right - rect.left) * ratio;
      dividers.push(
        Object.freeze({
          splitId: node.id,
          direction: "horizontal",
          ratio,
          branchRect: Object.freeze(rect),
          linePos: splitX,
          start: rect.top,
          end: rect.bottom,
        }),
      );
      visit(node.first, { left: rect.left, top: rect.top, right: splitX, bottom: rect.bottom });
      visit(node.second, { left: splitX, top: rect.top, right: rect.right, bottom: rect.bottom });
      return;
    }

    const splitY = rect.top + (rect.bottom - rect.top) * ratio;
    dividers.push(
      Object.freeze({
        splitId: node.id,
        direction: "vertical",
        ratio,
        branchRect: Object.freeze(rect),
        linePos: splitY,
        start: rect.left,
        end: rect.right,
      }),
    );
    visit(node.first, { left: rect.left, top: rect.top, right: rect.right, bottom: splitY });
    visit(node.second, { left: rect.left, top: splitY, right: rect.right, bottom: rect.bottom });
  };

  visit(tree, { left: 0, top: 0, right: 1, bottom: 1 });

  const paneById = new Map<string, SplitPaneGeometry>();
  for (const pane of panes) {
    paneById.set(pane.paneId, pane);
  }

  return Object.freeze({
    panes: Object.freeze(panes),
    paneById,
    dividers: Object.freeze(dividers),
  });
}

export function resolveSplitDropZone(relX: number, relY: number): SplitDropZone {
  const x = Math.max(0, Math.min(1, relX));
  const y = Math.max(0, Math.min(1, relY));
  const distLeft = x;
  const distRight = 1 - x;
  const distTop = y;
  const distBottom = 1 - y;
  const minDist = Math.min(distLeft, distRight, distTop, distBottom);

  if (minDist > SPLIT_DROP_EDGE_THRESHOLD) {
    return "center";
  }
  if (minDist === distLeft) return "left";
  if (minDist === distRight) return "right";
  if (minDist === distTop) return "top";
  return "bottom";
}

function overlapLength(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

export function findAdjacentPaneInDirection(
  geometry: SplitLayoutGeometry,
  currentPaneId: string,
  direction: SplitFocusDirection,
): string | null {
  const current = geometry.paneById.get(currentPaneId);
  if (!current) return null;

  const curRect = current.rect;
  const curCx = (curRect.left + curRect.right) / 2;
  const curCy = (curRect.top + curRect.bottom) / 2;

  let bestPaneId: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of geometry.panes) {
    if (candidate.paneId === currentPaneId) continue;
    const r = candidate.rect;
    const candCx = (r.left + r.right) / 2;
    const candCy = (r.top + r.bottom) / 2;

    let primaryGap = -1;
    let crossOverlap = 0;
    let crossCenterDist = 0;

    if (direction === "right") {
      if (r.left < curRect.right - GEOMETRY_EPSILON) continue;
      primaryGap = Math.max(0, r.left - curRect.right);
      crossOverlap = overlapLength(curRect.top, curRect.bottom, r.top, r.bottom);
      crossCenterDist = Math.abs(candCy - curCy);
    } else if (direction === "left") {
      if (r.right > curRect.left + GEOMETRY_EPSILON) continue;
      primaryGap = Math.max(0, curRect.left - r.right);
      crossOverlap = overlapLength(curRect.top, curRect.bottom, r.top, r.bottom);
      crossCenterDist = Math.abs(candCy - curCy);
    } else if (direction === "down") {
      if (r.top < curRect.bottom - GEOMETRY_EPSILON) continue;
      primaryGap = Math.max(0, r.top - curRect.bottom);
      crossOverlap = overlapLength(curRect.left, curRect.right, r.left, r.right);
      crossCenterDist = Math.abs(candCx - curCx);
    } else {
      if (r.bottom > curRect.top + GEOMETRY_EPSILON) continue;
      primaryGap = Math.max(0, curRect.top - r.bottom);
      crossOverlap = overlapLength(curRect.left, curRect.right, r.left, r.right);
      crossCenterDist = Math.abs(candCx - curCx);
    }

    // Strongly prefer panes that share a perpendicular overlap along the travel direction.
    const overlapPenalty = crossOverlap > GEOMETRY_EPSILON ? 0 : 10;
    const score = overlapPenalty + primaryGap * 4 + crossCenterDist;
    if (score < bestScore) {
      bestScore = score;
      bestPaneId = candidate.paneId;
    }
  }

  return bestPaneId;
}

function formatEdgeOffset(fraction: number, insetPx: number): string {
  const pct = `${(fraction * 100).toFixed(4)}%`;
  if (insetPx === 0) return pct;
  return insetPx > 0 ? `calc(${pct} + ${insetPx}px)` : `calc(${pct} - ${Math.abs(insetPx)}px)`;
}

export function rectToCssInset(
  rect: SplitPaneRect,
  halfGutterPx = 4,
): {
  readonly left: string;
  readonly right: string;
  readonly top: string;
  readonly bottom: string;
} {
  return {
    left: formatEdgeOffset(rect.left, rect.left > GEOMETRY_EPSILON ? halfGutterPx : 0),
    right: formatEdgeOffset(1 - rect.right, rect.right < 1 - GEOMETRY_EPSILON ? halfGutterPx : 0),
    top: formatEdgeOffset(rect.top, rect.top > GEOMETRY_EPSILON ? halfGutterPx : 0),
    bottom: formatEdgeOffset(
      1 - rect.bottom,
      rect.bottom < 1 - GEOMETRY_EPSILON ? halfGutterPx : 0,
    ),
  };
}

export function dividerToCssPosition(
  divider: SplitDividerGeometry,
  gutterPx = 8,
  endInsetPx = gutterPx / 2,
): {
  readonly left: string;
  readonly top: string;
  readonly right?: string;
  readonly bottom?: string;
  readonly width?: string;
  readonly height?: string;
} {
  const half = gutterPx / 2;
  if (divider.direction === "horizontal") {
    return {
      left: formatEdgeOffset(divider.linePos, -half),
      width: `${gutterPx}px`,
      top: formatEdgeOffset(divider.start, divider.start > GEOMETRY_EPSILON ? endInsetPx : 0),
      bottom: formatEdgeOffset(
        1 - divider.end,
        divider.end < 1 - GEOMETRY_EPSILON ? endInsetPx : 0,
      ),
    };
  }
  return {
    top: formatEdgeOffset(divider.linePos, -half),
    height: `${gutterPx}px`,
    left: formatEdgeOffset(divider.start, divider.start > GEOMETRY_EPSILON ? endInsetPx : 0),
    right: formatEdgeOffset(1 - divider.end, divider.end < 1 - GEOMETRY_EPSILON ? endInsetPx : 0),
  };
}

export function isTopEdgeRect(rect: SplitPaneRect): boolean {
  return rect.top < GEOMETRY_EPSILON;
}

export function isTopRightRect(rect: SplitPaneRect): boolean {
  return rect.top < GEOMETRY_EPSILON && rect.right > 1 - GEOMETRY_EPSILON;
}

export function isTopLeftRect(rect: SplitPaneRect): boolean {
  return rect.top < GEOMETRY_EPSILON && rect.left < GEOMETRY_EPSILON;
}
