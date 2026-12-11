export function iosAlignedHeaderTitleWidth(
  columnWidth: number,
  nativeItemsWidth: number | null,
  leadingCount: number,
  trailingCount: number,
): number {
  // UIKit's glass groups need more room than the items' nominal widths.
  const reservedWidth = 72 + 48 * (leadingCount + trailingCount);
  return Math.max(0, columnWidth - Math.max(nativeItemsWidth ?? 0, reservedWidth));
}
