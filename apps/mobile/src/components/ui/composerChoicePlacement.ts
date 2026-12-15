export function placeComposerPanel(input: {
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly bottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorHeight: number;
}) {
  const gap = 8;
  const leftLimit = Math.max(12, input.insetLeft + gap);
  const rightLimit = input.width - Math.max(12, input.insetRight + gap);
  const width = Math.min(372, Math.max(0, rightLimit - leftLimit));
  const left = Math.max(leftLimit, Math.min(rightLimit - width, input.anchorX - width / 2));
  const top = input.top + gap;
  const limit = Math.max(top, input.height - input.bottom - gap);
  const above = Math.min(limit, input.anchorY - gap);
  const below = Math.max(top, input.anchorY + input.anchorHeight + gap);
  const minimum = 184;
  if (above - top < minimum && limit - below >= minimum) {
    return { left, width, top: below, maxHeight: limit - below };
  }
  const end = Math.min(limit, Math.max(above, top + minimum));
  return { left, width, bottom: input.height - end, maxHeight: end - top };
}
