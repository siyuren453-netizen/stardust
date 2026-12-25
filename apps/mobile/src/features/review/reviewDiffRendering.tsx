import { Platform, Text as NativeText, View } from "react-native";

import { cn } from "../../lib/cn";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { MOBILE_CODE_SURFACE } from "../../lib/typography";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

import type { ReviewRenderableLineRow } from "./reviewModel";
import type { ReviewHighlightedToken } from "./reviewHighlightedToken.types";

export const REVIEW_MONO_FONT_FAMILY = Platform.select({
  ios: "ui-monospace",
  android: "monospace",
  default: "monospace",
});

const REVIEW_DIFF_LINE_HEIGHT = MOBILE_CODE_SURFACE.rowHeight;

export function renderVisibleWhitespace(value: string): string {
  const expandedTabs = value.replace(/\t/g, "    ");
  return expandedTabs.replace(/^( +)/, (leading) => leading.replaceAll(" ", "\u00A0"));
}

export function changeTone(change: ReviewRenderableLineRow["change"]): string {
  if (change === "add") return "bg-emerald-500/10";
  if (change === "delete") return "bg-rose-500/10";
  return "bg-card";
}

export function ReviewChangeBar(props: {
  readonly change: ReviewRenderableLineRow["change"];
  readonly height?: number;
}) {
  const tokens = useGlimmerDepthTokens();
  const height = props.height ?? REVIEW_DIFF_LINE_HEIGHT;
  const barColor =
    props.change === "add"
      ? tokens.diffAddBar
      : props.change === "delete"
        ? tokens.diffDelBar
        : tokens.hairline;

  return (
    <View className="w-[3px] overflow-hidden" style={{ height }}>
      <View
        style={{
          flex: 1,
          width: 3,
          backgroundColor: barColor,
          opacity: props.change === "context" ? 0.45 : 0.88,
        }}
      />
    </View>
  );
}

export function DiffTokenText(props: {
  readonly tokens: ReadonlyArray<ReviewHighlightedToken> | null;
  readonly fallback: string;
  readonly change?: ReviewRenderableLineRow["change"];
  readonly className?: string;
  readonly fontSize?: number;
  readonly lineHeight?: number;
}) {
  const depthTokens = useGlimmerDepthTokens();
  const fontSize = props.fontSize ?? MOBILE_CODE_SURFACE.fontSize;
  const lineHeight = props.lineHeight ?? MOBILE_CODE_SURFACE.rowHeight;
  const highlightColor =
    props.change === "add"
      ? themeColorWithAlpha(depthTokens.diffAddBar, depthTokens.isDark ? 0.24 : 0.18)
      : props.change === "delete"
        ? themeColorWithAlpha(depthTokens.diffDelBar, depthTokens.isDark ? 0.24 : 0.18)
        : undefined;

  if (!props.tokens || props.tokens.length === 0) {
    return (
      <NativeText
        numberOfLines={1}
        selectable
        className={cn("font-normal text-foreground", props.className)}
        style={{
          fontFamily: REVIEW_MONO_FONT_FAMILY,
          fontSize,
          lineHeight,
        }}
      >
        {renderVisibleWhitespace(props.fallback || " ")}
      </NativeText>
    );
  }

  return (
    <NativeText
      numberOfLines={1}
      selectable
      className={cn("font-normal text-foreground", props.className)}
      style={{
        fontFamily: REVIEW_MONO_FONT_FAMILY,
        fontSize,
        lineHeight,
      }}
    >
      {(() => {
        const starts = tokenStartOffsets(props.tokens);

        return props.tokens.map((token, index) => {
          const start = starts[index]!;

          const fontWeight =
            token.fontStyle !== null && (token.fontStyle & 2) === 2
              ? ("700" as const)
              : ("500" as const);
          const fontStyle =
            token.fontStyle !== null && (token.fontStyle & 1) === 1
              ? ("italic" as const)
              : ("normal" as const);

          return (
            <NativeText
              key={`${start}:${token.content.length}:${token.color ?? ""}:${token.fontStyle ?? ""}`}
              selectable
              style={{
                color: token.color ?? undefined,
                fontFamily: REVIEW_MONO_FONT_FAMILY,
                fontWeight,
                fontStyle,
                backgroundColor: token.diffHighlight ? highlightColor : undefined,
                borderRadius: token.diffHighlight ? 3 : undefined,
              }}
            >
              {token.content.length > 0 ? renderVisibleWhitespace(token.content) : " "}
            </NativeText>
          );
        });
      })()}
    </NativeText>
  );
}

function tokenStartOffsets(tokens: ReadonlyArray<{ readonly content: string }>): number[] {
  const starts: number[] = [];
  let offset = 0;
  for (const token of tokens) {
    starts.push(offset);
    offset += token.content.length;
  }
  return starts;
}
