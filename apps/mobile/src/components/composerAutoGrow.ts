import { useState } from "react";
import { Platform } from "react-native";

import type { ScaledTextRole } from "../features/settings/appearance/useScaledTextRole";

const AUTO_GROW_EDITOR_MIN_INSET = 8;
const AUTO_GROW_EDITOR_MAX_INSET = 12;

export function resolveAutoGrowComposerEditorMetrics(input: {
  readonly text: ScaledTextRole;
  readonly value: string;
  readonly contentHeight: number;
  readonly minHeight: number;
  readonly maxLines?: number;
  readonly platformOs: string;
}): {
  readonly inset: number;
  readonly height: number;
  readonly scrollEnabled: boolean;
  readonly singleLineCentered: boolean;
} {
  const maxLines = input.maxLines ?? 4;
  const lineHeight = Math.max(1, input.text.lineHeight);
  const inset = Math.max(
    AUTO_GROW_EDITOR_MIN_INSET,
    Math.min(AUTO_GROW_EDITOR_MAX_INSET, Math.floor((input.minHeight - Math.ceil(lineHeight)) / 2)),
  );
  const minimum = Math.max(input.minHeight, Math.ceil(lineHeight) + 2 * inset);
  const effectiveContentHeight = input.value.length > 0 ? Math.max(0, input.contentHeight) : 0;
  const maxContentHeight = Math.ceil(lineHeight * maxLines);
  const height = Math.max(
    minimum,
    Math.min(maxContentHeight + 2 * inset, Math.ceil(effectiveContentHeight) + 2 * inset),
  );
  return {
    inset,
    height,
    scrollEnabled: input.platformOs === "android" || effectiveContentHeight >= maxContentHeight,
    singleLineCentered: effectiveContentHeight <= lineHeight * 1.5,
  };
}

export function useAutoGrowComposerEditor(
  text: ScaledTextRole,
  value: string,
  options?: { readonly minHeight?: number; readonly maxLines?: number },
) {
  const [contentHeight, setContentHeight] = useState(0);
  const metrics = resolveAutoGrowComposerEditorMetrics({
    text,
    value,
    contentHeight,
    minHeight: options?.minHeight ?? 44,
    maxLines: options?.maxLines ?? 4,
    platformOs: Platform.OS,
  });
  return {
    height: metrics.height,
    editorProps: {
      singleLineCentered: metrics.singleLineCentered,
      scrollEnabled: metrics.scrollEnabled,
      contentInsetVertical: metrics.inset,
      onContentSizeChange: (size: { readonly width: number; readonly height: number }) => {
        setContentHeight(size.height);
      },
    },
  };
}
