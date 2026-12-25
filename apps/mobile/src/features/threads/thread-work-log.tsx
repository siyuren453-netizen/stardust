import { ProviderIcon } from "../../components/ProviderIcon";
import { Button } from "../../components/ui/Button";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { isDarkThemeColor, themeColorWithContrast } from "../../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { ThreadSubagentGroup } from "./thread-subagent-group";
import { ProposedPlanCard } from "./ProposedPlanCard";
import {
  WorkLogLabel,
  WorkLogBlock,
  WorkLogRows,
  WorkLogIconSlot,
  WorkLogPressable,
} from "./work-log-layout";
import { QuestionAnswerHistory } from "./QuestionAnswerHistory";
import { McpSignInSheet, type McpSignInTarget } from "./McpSignInSheet";
import { ThreadCommandOutput, useCommandOutputStreaming } from "./thread-command-output";
import {
  getQuestionAnswerPreview,
  hasQuestionAnswer,
} from "@t3tools/client-runtime/work-log/user-input";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { Image } from "expo-image";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { ThoughtTranslationBlock, type SourcePathSpan } from "../../custom";
import { MaskedView } from "@expo/ui/community/masked-view";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useIsFocused } from "@react-navigation/native";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Animated as NativeAnimated,
  type ColorValue,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  useAnimatedValue,
  View,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type EnvironmentId,
  type RunId,
  type ThreadId,
  type ToolActivityIcon,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as DateTime from "effect/DateTime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { toolActivityFaviconUrl } from "@t3tools/shared/favicon";
import { isJavaScriptReplTool } from "@t3tools/shared/toolActivity";
import { useMarkdownCodeHighlight } from "./markdownCodeHighlightState";
import { highlightCommand, type HighlightedLines, withTokenStarts } from "../../lib/highlights";
import {
  commandHighlightLanguage,
  withVisibleControlCharacters,
} from "@t3tools/client-runtime/work-log/command-label";

import { AppText as Text } from "../../components/ui/AppText";
import { T3Wordmark } from "../../components/T3Wordmark";
import { BrowserAppIcon } from "./BrowserAppIcon";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useThreadOptionalFeature } from "./thread-optional-features";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../lib/layout";
import {
  formatItemFullDetail,
  type ThreadFeedActivity,
  workEntryRowLabel,
} from "../../lib/threadActivity";
import {
  isJsonToolText,
  toolCallLines,
  turnItemOutputImages,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import { useTurnItemDetail } from "../../state/queries";
import {
  resolveThreadWorkGroupInitialScroll,
  type ThreadWorkGroupScrollPosition,
} from "./thread-feed-scroll-position";
import {
  resolveWorkEntryToolPresentation,
  toolGroupAction,
  type ToolGroupSummaryKind,
  workEntryViewedImagePath,
} from "@t3tools/client-runtime/work-log/presentation";
import { notificationChildThreadId } from "@t3tools/client-runtime/state/thread-execution";
import type { MarkdownImageRenderer } from "../../native/SelectableMarkdownText";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { FilePreviewGallery } from "../../components/ui/FilePreviewGallery";
import { ThreadMarkdownImage } from "./ThreadMarkdownImage";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useAssetUrl } from "../../state/assets";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { startShimmerSteps } from "./work-shimmer-steps";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatThreadDateTime } from "./messageTimestamp";

const SHIMMER_WIDTH = 72;
const SHIMMER_ICON_AND_GAP_WIDTH = 30;
export const THREAD_DISCLOSURE_TRANSITION_MS = 180;
const WORK_LOG_LAYOUT_TRANSITION = LinearTransition.duration(THREAD_DISCLOSURE_TRANSITION_MS);
const WORK_LOG_DETAIL_ENTER_TRANSITION = FadeIn.duration(140);
const WORK_LOG_DETAIL_EXIT_TRANSITION = FadeOut.duration(120);
type WorkContentIcon =
  | AppSymbolName
  | "browser"
  | "computer"
  | "device"
  | "t3-code"
  | "pull-request";

function WorkLogIcon(props: {
  readonly icon: WorkContentIcon;
  readonly color: ColorValue;
  readonly colorClassName?: string;
  readonly highlighted?: boolean;
}) {
  const colorClassName = props.highlighted ? "accent-foreground" : props.colorClassName;
  if (props.icon === "t3-code") {
    return (
      <T3Wordmark height={10} {...(colorClassName ? { colorClassName } : { color: props.color })} />
    );
  }
  if (props.icon === "computer") {
    return (
      <BrowserAppIcon
        size={14}
        {...(colorClassName ? { colorClassName } : { color: props.color })}
      />
    );
  }
  return (
    <SymbolView
      name={
        props.icon === "pull-request"
          ? PullRequestGlyph.pullRequest
          : props.icon === "browser"
            ? { ios: "globe", android: "public" }
            : props.icon === "device"
              ? { ios: "iphone", android: "smartphone" }
              : props.icon
      }
      size={14}
      weight="medium"
      {...(colorClassName ? { tintColorClassName: colorClassName } : { tintColor: props.color })}
      type="monochrome"
    />
  );
}

export function ThreadDisclosureChevron(props: {
  readonly expanded: boolean;
  readonly collapsedDirection: "right" | "down";
  readonly size: number;
  readonly tintColor: ColorValue;
}) {
  const expandedAngle = props.collapsedDirection === "right" ? 90 : 180;
  const rotation = useSharedValue(props.expanded ? expandedAngle : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the chevron's Reanimated rotation value when the expanded state changes
  useLayoutEffect(() => {
    rotation.set(
      withTiming(props.expanded ? expandedAngle : 0, {
        duration: THREAD_DISCLOSURE_TRANSITION_MS,
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [expandedAngle, props.expanded, rotation]);

  const rotationStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <Animated.View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[{ width: props.size, height: props.size }, rotationStyle]}
    >
      <SymbolView
        name={props.collapsedDirection === "right" ? "chevron.right" : "chevron.down"}
        size={props.size}
        tintColor={props.tintColor}
        type="monochrome"
      />
    </Animated.View>
  );
}

function ShimmerWorkContent(props: {
  readonly textClassName?: string;
  readonly compact?: boolean;
  readonly environmentId?: EnvironmentId;
  readonly highlighted: boolean;
  readonly icon: WorkContentIcon;
  readonly iconNode?: ReactNode;
  readonly iconSubtleColor: ColorValue;
  readonly label: string;
  readonly onTextLayout?: ComponentProps<typeof Text>["onTextLayout"];
  readonly showIcon: boolean;
  readonly themeAppearance?: "light" | "dark";
  readonly toolIcon?: ToolActivityIcon;
}) {
  return (
    <View className="flex-row items-center gap-1.5">
      {props.showIcon ? (
        <View className="h-6 w-6 shrink-0 items-center justify-center">
          {props.iconNode !== undefined ? (
            props.iconNode
          ) : props.toolIcon && props.environmentId ? (
            <ToolActivityIconView
              environmentId={props.environmentId}
              icon={props.toolIcon}
              fallback={props.icon}
              fallbackColor={props.iconSubtleColor}
              themeAppearance={props.themeAppearance ?? "light"}
            />
          ) : (
            <WorkLogIcon
              icon={props.icon}
              color={props.iconSubtleColor}
              highlighted={props.highlighted}
            />
          )}
        </View>
      ) : null}
      <Text
        className={cn(
          "min-w-0 shrink",
          props.compact ? "text-xs" : "text-sm",
          props.highlighted ? "text-foreground" : "text-foreground-muted",
          props.textClassName,
        )}
        numberOfLines={1}
        onTextLayout={props.onTextLayout}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function ShimmeringWorkContent(props: {
  readonly className?: string;
  readonly textClassName?: string;
  readonly compact?: boolean;
  readonly environmentId?: EnvironmentId;
  readonly icon: WorkContentIcon;
  readonly iconNode?: ReactNode;
  readonly iconSubtleColor: ColorValue;
  readonly label: string;
  readonly showIcon: boolean;
  readonly themeAppearance?: "light" | "dark";
  readonly toolIcon?: ToolActivityIcon;
}) {
  const [availableWidth, setAvailableWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const screenIsFocused = useIsFocused();
  // Native from creation, so each setValue updates the view without a React render.
  const progress = useAnimatedValue(0, { useNativeDriver: true });
  const gradientId = `work-shimmer-${useId().replaceAll(":", "")}`;
  const contentWidth = Math.min(
    availableWidth,
    (props.showIcon ? SHIMMER_ICON_AND_GAP_WIDTH : 0) + Math.ceil(textWidth),
  );

  // Uses a native Animated value instead of Reanimated, whose per-frame commits
  // starve React's while commit pausing is disabled (package.json). See
  // docs/internals/16_performance-regressions.md.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps the native shimmer value on timers while visible and active, and stops them on cleanup
  useEffect(() => {
    progress.setValue(0);
    if (contentWidth <= 0 || reducedMotion || !appIsActive || !screenIsFocused) return;
    return startShimmerSteps(progress);
  }, [appIsActive, contentWidth, progress, reducedMotion, screenIsFocused]);

  // The React Compiler memoizes these, so re-renders don't rebuild the native
  // animation nodes.
  const sweepTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-SHIMMER_WIDTH, contentWidth],
  });
  const counterSweepTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [SHIMMER_WIDTH, -contentWidth],
  });

  return (
    <View
      className={cn("min-w-0 flex-1 overflow-hidden", props.className)}
      onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
    >
      <ShimmerWorkContent
        textClassName={props.textClassName}
        compact={props.compact}
        environmentId={props.environmentId}
        highlighted={false}
        icon={props.icon}
        iconNode={props.iconNode}
        iconSubtleColor={props.iconSubtleColor}
        label={props.label}
        showIcon={props.showIcon}
        themeAppearance={props.themeAppearance}
        toolIcon={props.toolIcon}
        onTextLayout={(event) => setTextWidth(event.nativeEvent.lines[0]?.width ?? 0)}
      />
      {!reducedMotion && appIsActive && screenIsFocused && contentWidth > 0 ? (
        <NativeAnimated.View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            overflow: "hidden",
            width: SHIMMER_WIDTH,
            transform: [{ translateX: sweepTranslateX }],
          }}
        >
          <MaskedView
            style={StyleSheet.absoluteFill}
            maskElement={
              <Svg width="100%" height="100%">
                <Defs>
                  <LinearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="0%">
                    <Stop offset="0" stopColor="white" stopOpacity={0} />
                    <Stop offset="0.15" stopColor="white" stopOpacity={0.12} />
                    <Stop offset="0.35" stopColor="white" stopOpacity={0.55} />
                    <Stop offset="0.5" stopColor="white" stopOpacity={1} />
                    <Stop offset="0.65" stopColor="white" stopOpacity={0.55} />
                    <Stop offset="0.85" stopColor="white" stopOpacity={0.12} />
                    <Stop offset="1" stopColor="white" stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
              </Svg>
            }
          >
            <NativeAnimated.View
              style={{ width: availableWidth, transform: [{ translateX: counterSweepTranslateX }] }}
            >
              <ShimmerWorkContent
                textClassName={props.textClassName}
                compact={props.compact}
                environmentId={props.environmentId}
                highlighted
                icon={props.icon}
                iconNode={props.iconNode}
                iconSubtleColor={props.iconSubtleColor}
                label={props.label}
                showIcon={props.showIcon}
                themeAppearance={props.themeAppearance}
                toolIcon={props.toolIcon}
              />
            </NativeAnimated.View>
          </MaskedView>
        </NativeAnimated.View>
      ) : null}
    </View>
  );
}

function workRowSymbolName(icon: ThreadFeedActivity["icon"]): WorkContentIcon {
  switch (icon) {
    case "agent":
      return "robot";
    case "alert":
      return { ios: "exclamationmark.triangle", android: "error" };
    case "browser":
      return { ios: "safari", android: "public" };
    case "check":
      return { ios: "checkmark", android: "check" };
    case "command":
      return { ios: "terminal", android: "terminal" };
    case "computer":
      return "computer";
    case "code":
      return "chevron.left.forwardslash.chevron.right";
    case "edit":
      return { ios: "square.and.pencil", android: "edit" };
    case "eye":
      return { ios: "eye", android: "visibility" };
    case "globe":
      return { ios: "globe", android: "public" };
    case "search":
      return "magnifyingglass";
    case "stop":
      return "stop.fill";
    case "hammer":
      return { ios: "hammer", android: "construction" };
    case "lock":
      return { ios: "lock", android: "lock" };
    case "message":
      return { ios: "bubble.left", android: "chat_bubble" };
    case "warning":
      return { ios: "xmark", android: "close" };
    case "wrench":
      return { ios: "wrench", android: "build" };
    case "zap":
      return { ios: "bolt", android: "bolt" };
  }
}

// Animate only fresh rows; virtualization remounts old rows during scrolling.
const FRESH_ROW_WINDOW_MS = 3_000;
function isFreshRow(createdAt: string): boolean {
  const timestamp = Date.parse(createdAt);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ROW_WINDOW_MS;
}

// Match min-h-8; disable exact sizing when native accessibility scaling can exceed it.
const WORK_ROW_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;
const WORK_ROW_GAP = 1;
const WORK_LOG_BOTTOM_MARGIN = 3.5;
const WORK_GROUP_MAX_HEIGHT = 256;
const WORK_GROUP_EDGE_FADE_HEIGHT = 12;

export const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

function workLogRowsHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  rowHeight = WORK_ROW_HEIGHT,
): number {
  return activities.length * rowHeight + Math.max(0, activities.length - 1) * WORK_ROW_GAP;
}

export function collapsedWorkLogHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  continues = false,
): number {
  const bottomMargin = continues ? 0 : WORK_LOG_BOTTOM_MARGIN;
  if (activities.length === 0) {
    return 0;
  }
  if (activities[0]?.projectedItem.item.type === "subagent") {
    return bottomMargin + WORK_ROW_HEIGHT;
  }
  const height = workLogRowsHeight(activities);
  return (
    bottomMargin +
    (activities[0]?.groupedToolDetail ? Math.min(height, WORK_GROUP_MAX_HEIGHT) : height)
  );
}

interface ThreadWorkLogProps {
  readonly continuesWorkLog?: boolean | undefined;
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly anchorKey: string;
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot?: string | null | undefined;
  readonly copiedRowId: string | null;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly scrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
  readonly iconSubtleColor: ColorValue;
  readonly edgeFadeColor: string;
  readonly themeAppearance: "light" | "dark";
  readonly onCopyRow: (rowId: string, value: string) => void;
  /** `groupId` is the group a lone call stands in for; it opens and closes with the row. */
  readonly onToggleRow: (rowId: string, anchorKey: string, groupId?: string) => void;
  readonly renderImage: MarkdownImageRenderer;
  readonly renderReasoning: (text: string) => ReactNode;
  readonly onPressSourcePath?: (span: Extract<SourcePathSpan, { readonly kind: "path" }>) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}

export function ThreadWorkLog(props: ThreadWorkLogProps) {
  const renderRow = (row: ThreadFeedActivity) => (
    <ThreadWorkLogRow
      key={row.id}
      row={row}
      anchorKey={props.anchorKey}
      copied={props.copiedRowId === row.id}
      expanded={props.expandedRows[row.id] ?? false}
      environmentId={props.environmentId}
      iconSubtleColor={props.iconSubtleColor}
      onCopyRow={props.onCopyRow}
      onToggleRow={props.onToggleRow}
      renderImage={props.renderImage}
      renderReasoning={props.renderReasoning}
      onPressSourcePath={props.onPressSourcePath}
      onPressPreview={props.onPressPreview}
      themeAppearance={props.themeAppearance}
    />
  );

  if (props.activities.length === 0) {
    return null;
  }

  const plan = props.activities[0]?.projectedItem.item;
  if (plan?.type === "proposed_plan") {
    return (
      <ProposedPlanCard
        environmentId={props.environmentId}
        workspaceRoot={props.workspaceRoot}
        markdown={plan.markdown}
        renderMarkdown={props.renderReasoning}
      />
    );
  }

  if (props.activities[0]?.projectedItem.item.type === "subagent") {
    return <ThreadSubagentGroup {...props} />;
  }

  return (
    <WorkLogBlock continues={props.continuesWorkLog}>
      {props.activities[0]?.groupedToolDetail && props.activities.length > 8 ? (
        <ThreadWorkGroupList
          activities={props.activities}
          edgeFadeColor={props.edgeFadeColor}
          expandedRows={props.expandedRows}
          groupId={props.anchorKey}
          rowSizing={props.rowSizing}
          scrollPositions={props.scrollPositions}
          renderRow={renderRow}
        />
      ) : (
        <WorkLogRows>{props.activities.map(renderRow)}</WorkLogRows>
      )}
    </WorkLogBlock>
  );
}

const WORK_GROUP_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { dataAppend: true },
} as const;

function ThreadWorkGroupList(props: {
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly edgeFadeColor: string;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly groupId: string;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly scrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
  readonly renderRow: (row: ThreadFeedActivity) => ReactNode;
}) {
  const estimatedRowsHeight = workLogRowsHeight(
    props.activities,
    props.rowSizing.estimatedRowHeight,
  );
  const savedPosition = props.scrollPositions.get(props.groupId);
  const initialPosition = props.activities.some((row) => row.id === savedPosition?.rowId)
    ? savedPosition
    : undefined;
  const initialScrollIndex = resolveThreadWorkGroupInitialScroll(props.activities, initialPosition);
  const listRef = useRef<LegendListRef>(null);
  const previousTextSize = useRef(props.rowSizing.textSizeKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the list's cached row sizes when the text size changes
  useLayoutEffect(() => {
    if (previousTextSize.current === props.rowSizing.textSizeKey) return;
    previousTextSize.current = props.rowSizing.textSizeKey;
    listRef.current?.clearCaches({ mode: "sizes" });
  }, [props.rowSizing.textSizeKey]);
  const loadedRef = useRef(false);
  const [contentHeight, setContentHeight] = useState(estimatedRowsHeight);
  const height = Math.min(contentHeight, WORK_GROUP_MAX_HEIGHT);
  const scrollOffset = useSharedValue(initialPosition?.scrollOffset ?? 0);
  const sharedValues = { scrollOffset };

  // Each edge fades only while content continues past it. Scroll offset stays
  // on the UI thread; only content-size changes update React state.
  const topFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, scrollOffset.value) / WORK_GROUP_EDGE_FADE_HEIGHT),
  }));
  const bottomFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(
      1,
      Math.max(0, contentHeight - height - scrollOffset.value) / WORK_GROUP_EDGE_FADE_HEIGHT,
    ),
  }));
  const rememberPosition = (scroll: number) => {
    if (!loadedRef.current) return;
    const position = listRef.current?.anchorVisibleContent({ hold: false });
    if (!position) return;
    props.scrollPositions.set(props.groupId, {
      rowId: position.key,
      offsetWithinRow: position.offset,
      scrollOffset: scroll,
    });
  };
  const handleMetricsChange = () => {
    const metrics = listRef.current?.getState();
    if (!metrics) return;
    setContentHeight(Math.max(1, metrics.contentLength));
    rememberPosition(metrics.scroll);
  };
  const handleReady = () => {
    loadedRef.current = true;
    handleMetricsChange();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to LegendList's totalSize state to report content height in the same commit
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("totalSize", handleMetricsChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleMetricsChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [handleMetricsChange]);
  const getFixedItemSize = (row: ThreadFeedActivity, index: number) =>
    props.expandedRows[row.id] || props.rowSizing.fixedRowHeight === undefined
      ? undefined
      : props.rowSizing.fixedRowHeight + (index < props.activities.length - 1 ? WORK_ROW_GAP : 0);
  const renderItem = ({ item, index }: { item: ThreadFeedActivity; index: number }) => (
    <View className={index < props.activities.length - 1 ? "pb-px" : undefined}>
      {props.renderRow(item)}
    </View>
  );

  return (
    <View style={{ height, overflow: "hidden" }}>
      {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- Nested in a fixed-height card inside the thread feed, which owns the header's scroll view. */}
      <AnimatedLegendList
        ref={listRef}
        data={props.activities}
        dataKey={props.groupId}
        keyExtractor={workLogRowKey}
        estimatedItemSize={props.rowSizing.estimatedRowHeight + WORK_ROW_GAP}
        getFixedItemSize={getFixedItemSize}
        initialScrollIndex={initialScrollIndex}
        recycleItems={false}
        extraData={props.renderRow}
        renderItem={renderItem}
        sharedValues={sharedValues}
        onReady={handleReady}
        onScroll={handleMetricsChange}
        onLayout={handleMetricsChange}
        maintainScrollAtEnd={WORK_GROUP_MAINTAIN_SCROLL_AT_END}
        maintainScrollAtEndThreshold={1 / Math.max(1, height)}
        maintainVisibleContentPosition
        nestedScrollEnabled
        directionalLockEnabled
        showsVerticalScrollIndicator
        scrollsToTop={false}
        bounces={false}
        keyboardShouldPersistTaps="handled"
        style={{ height }}
      />
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 top-0"
        style={[{ height: WORK_GROUP_EDGE_FADE_HEIGHT }, topFadeStyle]}
      >
        <EdgeFade color={props.edgeFadeColor} direction="down" />
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0"
        style={[{ height: WORK_GROUP_EDGE_FADE_HEIGHT }, bottomFadeStyle]}
      >
        <EdgeFade color={props.edgeFadeColor} direction="up" />
      </Animated.View>
    </View>
  );
}

/** A screen-colored gradient painted over the list edge that still has content past it. */
function EdgeFade(props: { readonly color: string; readonly direction: "up" | "down" }) {
  const gradientId = `work-group-fade-${useId().replaceAll(":", "")}`;
  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
          <Stop
            offset={0}
            stopColor={props.color}
            stopOpacity={props.direction === "down" ? 1 : 0}
          />
          <Stop
            offset={1}
            stopColor={props.color}
            stopOpacity={props.direction === "down" ? 0 : 1}
          />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}

function workLogRowKey(row: ThreadFeedActivity): string {
  return row.id;
}

function WorkspacePreparationRetryButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}) {
  const retryable = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(props.environmentId, props.threadId)),
    (thread) => {
      const run = thread?.projection.runs.find((candidate) => candidate.id === props.runId);
      return run?.status === "failed" && run.workspacePreparation !== undefined;
    },
  );
  const gt = useGT();
  const retry = useAtomCommand(threadEnvironment.retryWorkspacePreparation, "retry setup");
  const [busy, setBusy] = useState(false);
  if (!retryable) return null;
  return (
    <View className="ml-7 mt-2">
      <Button
        label={gt("Retry")}
        tone="secondary"
        accessibilityLabel={gt("Retry workspace preparation")}
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void Haptics.selectionAsync();
          void retry({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, runId: props.runId },
          }).finally(() => setBusy(false));
        }}
        icon="arrow.clockwise"
      />
    </View>
  );
}

function ToolCodeText({
  code,
  language,
  theme,
}: {
  readonly code: string;
  readonly language: "typescript" | "html" | "json";
  readonly theme: "light" | "dark";
}) {
  const lines = useMarkdownCodeHighlight({ code, language, theme, enabled: true });
  return <HighlightedCodeText code={code} lines={lines} />;
}

function CommandCodeText({
  command,
  theme,
}: {
  readonly command: string;
  readonly theme: "light" | "dark";
}) {
  const code = withVisibleControlCharacters(command.trim());
  const lines = useMemo(
    () => highlightCommand(code, commandHighlightLanguage(code), theme),
    [code, theme],
  );
  return <HighlightedCodeText code={code} lines={lines} />;
}

function HighlightedCodeText({
  code,
  lines,
  textColor,
}: {
  readonly code: string;
  readonly lines: HighlightedLines | null;
  readonly textColor?: string | undefined;
}) {
  const highlighted = (lines ? withTokenStarts(lines) : undefined)?.flatMap((line, lineIndex) => {
    const separator = lineIndex > 0 ? "\n" : "";
    return [
      separator,
      ...line.map(({ token, start }) => {
        // Plain RN Text inherits the mono font; AppText would reset it to sans.
        return (
          <RNText key={start} style={token.color ? { color: token.color } : undefined}>
            {token.content}
          </RNText>
        );
      }),
    ];
  });
  return (
    <Text
      selectable
      className="font-mono text-xs leading-normal text-foreground"
      style={textColor ? { color: textColor } : undefined}
    >
      {highlighted ?? code}
    </Text>
  );
}

function ToolCallDetailBody(props: {
  readonly call: NonNullable<ReturnType<typeof toolCallLines>>;
  readonly isReplTool: boolean;
  readonly textColor: string;
  readonly mutedColor: string;
  readonly codeTheme: "light" | "dark";
}) {
  const { call, isReplTool, textColor, mutedColor, codeTheme } = props;
  const entries = [
    call.command ? (
      <CommandCodeText key="command" command={call.command} theme={codeTheme} />
    ) : null,
    ...(call.args ?? []).map(([key, value]) => {
      const language =
        key === "html"
          ? "html"
          : key === "code" && isReplTool
            ? "typescript"
            : isJsonToolText(value)
              ? "json"
              : null;
      return language ? (
        <View key={key} className="mt-1">
          <Text className="font-mono text-[11px] leading-normal" style={{ color: mutedColor }}>
            {key}
          </Text>
          <ToolCodeText code={value} language={language} theme={codeTheme} />
        </View>
      ) : (
        `${key} ${value}`
      );
    }),
    call.argsText,
  ].filter((line) => Boolean(line));

  return (
    <>
      {entries.map(
        (line, index) =>
          /* oxlint-disable react/no-array-index-key -- Log lines are stateless positions within this output. */ typeof line ===
          "string" ? (
            <Text
              key={`${index}:${line}`}
              selectable
              className="font-mono text-xs leading-normal"
              style={{ color: textColor }}
            >
              {isJsonToolText(line) ? (
                <ToolCodeText code={line} language="json" theme={codeTheme} />
              ) : (
                line
              )}
            </Text>
          ) : (
            line
          ) /* oxlint-enable react/no-array-index-key */,
      )}
    </>
  );
}

// Rows that aren't sign-in notices read this, so every row reads an atom.
const NOT_SIGNED_IN = Atom.make(false);

const ThreadWorkLogRow = function ThreadWorkLogRow(
  props: Omit<
    ThreadWorkLogProps,
    | "continuesWorkLog"
    | "activities"
    | "copiedRowId"
    | "edgeFadeColor"
    | "expandedRows"
    | "rowSizing"
    | "scrollPositions"
  > & {
    readonly row: ThreadFeedActivity;
    readonly copied: boolean;
    readonly expanded: boolean;
  },
) {
  const { row, expanded } = props;
  const tokens = useGlimmerDepthTokens(props.themeAppearance);
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const openLinkedThread = useOpenLinkedThread();
  const canSignInToMcp = useAtomValue(
    threadEnvironment.mcpSignInStart.permissionAtom(props.environmentId),
  );
  const [mcpSignInOpen, setMcpSignInOpen] = useState(false);
  const signInNotice = row.projectedItem.item;
  const mcpSignedIn = useAtomValue(
    signInNotice.type === "system_notice" && signInNotice.mcpSignIn !== undefined
      ? threadEnvironment.mcpSignedInAtom(props.environmentId, {
          threadId: signInNotice.threadId,
          server: signInNotice.mcpSignIn.server,
          noticeAt: DateTime.toEpochMillis(signInNotice.updatedAt),
        })
      : NOT_SIGNED_IN,
  );
  const streamsOutput =
    useCommandOutputStreaming(props.environmentId) &&
    row.projectedItem.item.type === "command_execution";
  const fetchedDetail = useTurnItemDetail(
    expanded && row.fetchesDetail && !streamsOutput
      ? { environmentId: props.environmentId, row: row.projectedItem }
      : null,
  );
  const failureItem = row.projectedItem.item;
  if (failureItem.type === "error" && failureItem.status === "failed") {
    const sharing = failureItem.failure.code === "subscription_sharing_unsupported_capability";
    const sharingBlocked = failureItem.failure.codexSharing?.blocked === true;
    const sharingTitle = sharing
      ? sharingBlocked
        ? gt("Codex sharing can’t recover yet")
        : gt("Codex sharing couldn’t continue")
      : undefined;
    const failureMessage = sharing
      ? sharingBlocked
        ? gt(
            "This conversation still has work or an approval in progress. Try again after it’s resolved.",
          )
        : gt(
            "Automatic recovery couldn’t complete this request. Your conversation is still here. Select another provider in the composer and send the request again.",
          )
      : failureItem.failure.message;
    const warning = failureItem.failure.class === "usage_limit";
    const timestamp = formatThreadDateTime(row.createdAt, locale);
    const resetAt = failureItem.failure.resetAt;
    // The reset time is the viewer's local time; naming the zone keeps it unambiguous.
    const resetTime = resetAt ? formatThreadDateTime(resetAt, locale, true) : null;
    const label = warning
      ? resetTime
        ? gt("Usage limit reached. Retry after {resetTime}.", { resetTime })
        : gt("Usage limit reached.")
      : (sharingTitle ?? row.summary);
    const errorRow = (
      <WorkLogPressable
        accessibilityLabel={
          warning
            ? label
            : gt("{summary}: {message}", {
                summary: label,
                message: failureMessage,
              })
        }
        accessibilityHint={gt("Long press to copy.")}
        onLongPress={() => props.onCopyRow(row.id, row.getCopyText())}
      >
        <View className="flex-1 py-1">
          <View className="flex-row items-center gap-1.5">
            <WorkLogIconSlot>
              <WorkLogIcon
                icon="exclamationmark.circle"
                color={props.iconSubtleColor}
                colorClassName={warning ? "accent-warning-foreground" : "accent-danger-foreground"}
              />
            </WorkLogIconSlot>
            <Text
              className={
                warning
                  ? "min-w-0 flex-1 font-t3-medium text-sm text-warning-foreground"
                  : "min-w-0 flex-1 font-t3-medium text-sm text-danger-foreground"
              }
            >
              {label}
            </Text>
            {props.copied ? (
              <Text
                className="shrink pr-1 font-t3-medium text-2xs text-update-foreground"
                numberOfLines={1}
              >
                <T>Copied</T>
              </Text>
            ) : null}
            <Text
              accessibilityLabel={
                timestamp ? new Date(row.createdAt).toLocaleString(locale) : undefined
              }
              className="shrink-0 text-xs text-foreground-muted"
            >
              {timestamp}
            </Text>
          </View>
          {!warning ? (
            <Text selectable className="ml-7 text-sm text-foreground">
              {failureMessage}
            </Text>
          ) : null}
          {failureItem.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE &&
          failureItem.runId !== null ? (
            <WorkspacePreparationRetryButton
              environmentId={props.environmentId}
              threadId={failureItem.threadId}
              runId={failureItem.runId}
            />
          ) : null}
        </View>
      </WorkLogPressable>
    );
    const verificationUrl = failureItem.failure.verificationUrl;
    return verificationUrl === undefined ? (
      errorRow
    ) : (
      <View>
        {errorRow}
        <View className="ml-7 mt-1.5 pb-1">
          <Button
            label={gt("Verify Google account")}
            size="compact"
            tone="secondary"
            onPress={() => void tryOpenExternalUrl(verificationUrl, "provider-auth")}
          />
        </View>
      </View>
    );
  }
  const notifiedSubagentThreadId =
    row.projectedItem.item.type === "notification"
      ? notificationChildThreadId(row.projectedItem.item.source)
      : undefined;
  const notice = row.projectedItem.item;
  const mcpSignInTarget: McpSignInTarget | null =
    canSignInToMcp &&
    notice.type === "system_notice" &&
    notice.mcpSignIn !== undefined &&
    notice.providerThreadId !== null
      ? {
          threadId: notice.threadId,
          providerThreadId: notice.providerThreadId,
          server: notice.mcpSignIn.server,
        }
      : null;
  // Signed in, the notice is an ordinary row again.
  const opensMcpSignIn = mcpSignInTarget !== null && !mcpSignedIn;
  // A sign-in notice opens its sheet instead; a nested button would be out of VoiceOver's reach.
  const canExpand = row.canExpand && notifiedSubagentThreadId === undefined && !opensMcpSignIn;
  const reasoning = row.projectedItem.item.type === "reasoning" ? row.projectedItem.item : null;
  const fetchedItem = fetchedDetail.data?.item ?? null;
  const isRead = toolGroupAction(row.workEntry) === "read";
  const shownItem = fetchedItem ?? row.projectedItem.item;
  const call =
    expanded && !isRead && shownItem.type === "command_execution"
      ? toolCallLines({ command: shownItem.input })
      : expanded && !isRead && shownItem.type === "dynamic_tool"
        ? toolCallLines({ args: shownItem.input })
        : expanded && shownItem.type === "file_search"
          ? toolCallLines({ args: { pattern: shownItem.pattern } })
          : expanded && shownItem.type === "web_search"
            ? toolCallLines({ args: { query: shownItem.patterns?.join(", ") } })
            : null;
  const failedExitCode =
    call && shownItem.type === "command_execution" && shownItem.exitCode
      ? shownItem.exitCode
      : null;
  const fullDetail =
    expanded && !reasoning && !call && !row.workEntry.questionAnswer
      ? fetchedItem && !isRead
        ? formatItemFullDetail(row.projectedItem, fetchedItem)
        : row.getFullDetail()
      : null;
  const outputImages = expanded && fetchedItem ? turnItemOutputImages(fetchedItem) : [];
  const viewedImagePath = workEntryViewedImagePath(row.workEntry);
  const fetchedOutput =
    !expanded || streamsOutput
      ? null
      : shownItem.type === "file_search" || shownItem.type === "web_search"
        ? turnItemOutputText(shownItem)
        : fetchedItem
          ? (turnItemOutputText(fetchedItem) ??
            (outputImages.length > 0 || viewedImagePath ? null : gt("No output.")))
          : fetchedDetail.error
            ? gt("Couldn't load output: {error}", { error: fetchedDetail.error })
            : row.fetchesDetail
              ? fetchedDetail.data
                ? gt("Output is no longer available.")
                : gt("Loading output…")
              : null;
  const fallbackTokens = getGlimmerDepthTokens(props.themeAppearance);
  const codeCardBg = tokens.codeCardBg ?? fallbackTokens.codeCardBg;
  const codeCardHeaderBg = tokens.codeCardHeaderBg ?? fallbackTokens.codeCardHeaderBg;
  const codeCardBorder = tokens.codeCardBorder ?? fallbackTokens.codeCardBorder;
  const codeCardText = tokens.codeCardText ?? fallbackTokens.codeCardText;
  const codeCardMuted = tokens.codeCardMuted ?? fallbackTokens.codeCardMuted;
  const codeCardTheme: "light" | "dark" = isDarkThemeColor(codeCardBg) ? "dark" : "light";
  const diffDelBg = tokens.diffDelBg ?? fallbackTokens.diffDelBg;
  const diffDelText = themeColorWithContrast(
    tokens.diffDelText ?? fallbackTokens.diffDelText,
    codeCardBg,
  );
  const isCodeTracePanel = !reasoning && !row.workEntry.questionAnswer;
  const traceHeaderLabel =
    shownItem.type === "command_execution"
      ? "shell"
      : shownItem.type === "dynamic_tool"
        ? shownItem.toolName
        : shownItem.type === "file_search"
          ? "search"
          : shownItem.type === "web_search"
            ? "web"
            : shownItem.type === "file_change"
              ? (shownItem.fileName.replaceAll("\\", "/").split("/").pop() ?? shownItem.fileName)
              : null;
  const exitLine =
    failedExitCode === null ? null : (
      <View
        className="mt-2 self-start px-2 py-0.5"
        style={{
          backgroundColor: diffDelBg,
          borderRadius: 6,
          borderCurve: "continuous",
        }}
      >
        <Text
          className="font-mono text-xs font-t3-semibold leading-normal"
          style={[GLIMMER_TABULAR_NUM_STYLE, { color: diffDelText }]}
        >
          {`exit ${failedExitCode}`}
        </Text>
      </View>
    );
  const toolPresentation = resolveWorkEntryToolPresentation(row.workEntry, undefined, messages);
  const previewText = row.groupStandIn?.label ?? workEntryRowLabel(row.workEntry, false, messages);
  const answerPreview = row.workEntry.questionAnswer
    ? getQuestionAnswerPreview(row.workEntry.questionAnswer)
    : null;
  const accessiblePreview = [previewText, answerPreview].filter(Boolean).join(": ");
  const displayText =
    row.groupStandIn?.label ?? workEntryRowLabel(row.workEntry, expanded, messages);
  const stepItem = row.projectedItem.item;
  const flatStepParts = (() => {
    if (reasoning) {
      const firstLine = reasoning.text.replace(/\s+/g, " ").trim();
      return {
        verb: gt("Thought", { $context: "flat process step verb for reasoning" }),
        target: firstLine || displayText,
        mono: false,
      };
    }
    if (stepItem.type === "file_change") {
      const fileBase =
        stepItem.fileName.replaceAll("\\", "/").split("/").pop() ?? stepItem.fileName;
      return {
        verb: gt("Edit", { $context: "flat process step verb for file change" }),
        target: fileBase,
        note: row.workEntry.detail?.trim() || undefined,
        mono: true,
      };
    }
    if (stepItem.type === "command_execution") {
      const cmd = stepItem.input.replace(/\s+/g, " ").trim();
      return {
        verb: gt("Check", { $context: "flat process step verb for command execution" }),
        target: cmd || displayText,
        mono: true,
      };
    }
    if (isRead) {
      const cleaned = displayText.replace(/^(?:Read|读取|查看)\s+/i, "").trim();
      const target = cleaned.replaceAll("\\", "/").split("/").pop() || cleaned;
      return {
        verb: gt("Read", { $context: "flat process step verb for reading files" }),
        target,
        mono: true,
      };
    }
    return null;
  })();
  const isStepLive = row.live || row.lifecycleStatus === "inProgress";
  const isSystemNotice = row.projectedItem.item.type === "system_notice";
  const isUsageLimit =
    row.projectedItem.item.type === "error" &&
    row.projectedItem.item.failure.class === "usage_limit" &&
    row.projectedItem.item.status !== "completed";
  const iconIsDestructive =
    !isSystemNotice && !isUsageLimit && (row.icon === "alert" || row.icon === "warning");
  const failed = row.status === "failure";
  const toolIcon = row.workEntry.toolIcon ?? row.workEntry.toolSource?.icon;
  const icon = reasoning ? "brain" : (toolPresentation?.icon ?? workRowSymbolName(row.icon));

  const isAnsweredQuestionCard =
    Boolean(row.workEntry.questionAnswer) &&
    hasQuestionAnswer(row.workEntry.questionAnswer!) &&
    !row.live;

  if (isAnsweredQuestionCard) {
    return (
      <Animated.View
        layout={WORK_LOG_LAYOUT_TRANSITION}
        className="my-1 py-1"
        {...(isFreshRow(row.createdAt) ? { entering: FadeIn.duration(200) } : {})}
      >
        <Pressable
          accessibilityRole={canExpand ? "button" : undefined}
          accessibilityLabel={accessiblePreview}
          accessibilityState={canExpand ? { expanded } : undefined}
          onPress={() => {
            if (canExpand) {
              void Haptics.selectionAsync();
              props.onToggleRow(row.id, props.anchorKey, row.groupStandIn?.groupId);
            }
          }}
          onLongPress={() => props.onCopyRow(row.id, row.getCopyText())}
          className="min-h-[44px] justify-center active:opacity-70"
        >
          <View className="flex-row items-start justify-between gap-2">
            <Text
              numberOfLines={expanded ? undefined : 2}
              className="min-w-0 flex-1 text-sm text-foreground-muted"
            >
              {displayText}
            </Text>
            <View className="max-w-[44%] flex-row items-center gap-1.5">
              <Text className="shrink font-t3-medium text-2xs text-foreground-muted">
                <T>Answered</T>
              </Text>
              {canExpand ? (
                <ThreadDisclosureChevron
                  expanded={expanded}
                  collapsedDirection="down"
                  size={11}
                  tintColor={props.iconSubtleColor}
                />
              ) : null}
            </View>
          </View>
          {!expanded && answerPreview ? (
            <Text numberOfLines={3} className="mt-1 font-t3-medium text-sm text-foreground">
              {answerPreview}
            </Text>
          ) : null}
        </Pressable>
        {expanded && row.workEntry.questionAnswer ? (
          <Animated.View
            entering={WORK_LOG_DETAIL_ENTER_TRANSITION}
            exiting={WORK_LOG_DETAIL_EXIT_TRANSITION}
            layout={WORK_LOG_LAYOUT_TRANSITION}
            className="mt-2"
          >
            <QuestionAnswerHistory
              environmentId={props.environmentId}
              answer={row.workEntry.questionAnswer}
            />
          </Animated.View>
        ) : null}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      layout={WORK_LOG_LAYOUT_TRANSITION}
      className="overflow-hidden"
      {...(isFreshRow(row.createdAt) ? { entering: FadeIn.duration(200) } : {})}
    >
      <WorkLogPressable
        accessibilityRole={
          notifiedSubagentThreadId !== undefined
            ? "link"
            : canExpand || opensMcpSignIn
              ? "button"
              : undefined
        }
        accessibilityLabel={
          failed
            ? gt("{preview}, tool call failed", { preview: accessiblePreview })
            : mcpSignInTarget !== null && mcpSignedIn
              ? gt("{preview}, signed in", { preview: accessiblePreview })
              : accessiblePreview
        }
        accessibilityHint={
          notifiedSubagentThreadId !== undefined
            ? gt("Opens this agent's thread. Long press to copy.")
            : opensMcpSignIn
              ? gt("Opens the sign-in. Long press to copy.")
              : canExpand
                ? expanded
                  ? gt("Double tap to hide full details. Long press to copy.")
                  : gt("Double tap to show full details. Long press to copy.")
                : gt("Long press to copy.")
        }
        accessibilityState={canExpand ? { expanded } : undefined}
        onPress={() => {
          if (notifiedSubagentThreadId !== undefined) {
            openLinkedThread({
              environmentId: String(props.environmentId),
              threadId: String(notifiedSubagentThreadId),
            });
            return;
          }
          if (opensMcpSignIn) {
            void Haptics.selectionAsync();
            setMcpSignInOpen(true);
            return;
          }
          if (canExpand) {
            void Haptics.selectionAsync();
            props.onToggleRow(row.id, props.anchorKey, row.groupStandIn?.groupId);
          }
        }}
        onLongPress={() => props.onCopyRow(row.id, row.getCopyText())}
      >
        <WorkLogIconSlot>
          {toolIcon ? (
            <ToolActivityIconView
              environmentId={props.environmentId}
              icon={toolIcon}
              fallback={icon}
              fallbackColor={props.iconSubtleColor}
              themeAppearance={props.themeAppearance}
            />
          ) : (
            <WorkLogIcon
              icon={icon}
              color={
                isUsageLimit ? tokens.warn : iconIsDestructive || failed ? tokens.bad : tokens.t3
              }
            />
          )}
        </WorkLogIconSlot>
        {flatStepParts && !expanded ? (
          <Text
            selectable={false}
            numberOfLines={1}
            ellipsizeMode="tail"
            className="min-w-0 flex-1 text-xs"
            style={{ color: isStepLive ? tokens.t1 : tokens.t2 }}
          >
            <Text className="font-t3-medium" style={{ color: isStepLive ? tokens.t1 : tokens.t3 }}>
              {`${flatStepParts.verb}  `}
            </Text>
            <Text
              className={flatStepParts.mono ? "font-mono" : undefined}
              style={{ color: isStepLive ? tokens.t1 : tokens.t2 }}
            >
              {flatStepParts.target}
            </Text>
            {flatStepParts.note ? (
              <Text style={{ color: tokens.t3 }}>{`  ${flatStepParts.note}`}</Text>
            ) : null}
          </Text>
        ) : (
          <Text
            selectable={false}
            numberOfLines={1}
            ellipsizeMode="tail"
            className={cn(
              "min-w-0 flex-1",
              row.groupedToolDetail ? "text-xs" : "text-sm",
              isStepLive ? "text-foreground" : "text-foreground-muted",
              isUsageLimit && "font-t3-medium text-warning-foreground",
              iconIsDestructive && "font-t3-medium text-danger-foreground",
            )}
          >
            {displayText}
            {answerPreview ? (
              <Text className="text-foreground-muted">{`  ${answerPreview}`}</Text>
            ) : null}
          </Text>
        )}

        <View className="max-w-[44%] flex-row items-center gap-px">
          {props.copied ? (
            <Text
              className="shrink pr-1 font-t3-medium text-2xs text-update-foreground"
              numberOfLines={1}
            >
              <T>Copied</T>
            </Text>
          ) : mcpSignInTarget !== null ? (
            <Text
              numberOfLines={1}
              className={cn(
                "shrink pr-1 font-t3-medium text-sm",
                mcpSignedIn ? "text-update-foreground" : "text-primary",
              )}
            >
              {mcpSignedIn ? <T>Signed in</T> : <T>Sign in</T>}
            </Text>
          ) : null}
          {failed && toolIcon !== undefined ? (
            <View
              className="h-4 w-4 items-center justify-center"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <SymbolView
                name="xmark"
                size={11}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
            </View>
          ) : null}
          <View className="h-4 w-4 items-center justify-center">
            {isStepLive ? (
              <RunningStatusRing
                appearance={props.themeAppearance}
                color={tokens.accentText}
                size={13}
                strokeWidth={1.6}
              />
            ) : canExpand ? (
              <ThreadDisclosureChevron
                expanded={expanded}
                collapsedDirection="down"
                size={11}
                tintColor={props.iconSubtleColor}
              />
            ) : null}
          </View>
        </View>
      </WorkLogPressable>
      {mcpSignInOpen && mcpSignInTarget !== null ? (
        <McpSignInSheet
          environmentId={props.environmentId}
          target={mcpSignInTarget}
          onClose={() => setMcpSignInOpen(false)}
        />
      ) : null}

      {expanded &&
      (reasoning ||
        fullDetail ||
        call ||
        fetchedOutput ||
        viewedImagePath ||
        outputImages.length > 0 ||
        row.workEntry.questionAnswer) ? (
        <Animated.View
          entering={WORK_LOG_DETAIL_ENTER_TRANSITION}
          exiting={WORK_LOG_DETAIL_EXIT_TRANSITION}
          layout={WORK_LOG_LAYOUT_TRANSITION}
          className={isCodeTracePanel ? "my-1.5 ml-3 overflow-hidden" : "my-1 ml-3.5 py-1 pl-4"}
          style={
            isCodeTracePanel
              ? {
                  borderRadius: 14,
                  borderCurve: "continuous",
                  backgroundColor: codeCardBg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: codeCardBorder,
                }
              : {
                  borderLeftWidth: StyleSheet.hairlineWidth,
                  borderLeftColor: tokens.hairlineStrong,
                }
          }
        >
          {isCodeTracePanel && traceHeaderLabel ? (
            <View
              className="flex-row items-center justify-between gap-2 px-3 py-1.5"
              style={{
                backgroundColor: codeCardHeaderBg,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: codeCardBorder,
              }}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                className="min-w-0 flex-1 font-mono text-[11px] font-t3-medium"
                style={{ color: codeCardMuted }}
              >
                {traceHeaderLabel}
              </Text>
              {failedExitCode !== null ? (
                <Text
                  className="font-mono text-[11px] font-t3-semibold"
                  style={[GLIMMER_TABULAR_NUM_STYLE, { color: diffDelText }]}
                >
                  {`exit ${failedExitCode}`}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View className={isCodeTracePanel ? "px-3 py-2.5" : undefined}>
            {row.workEntry.questionAnswer ? (
              <QuestionAnswerHistory
                environmentId={props.environmentId}
                answer={row.workEntry.questionAnswer}
              />
            ) : null}
            {viewedImagePath ? (
              <View className="pb-1.5">
                {props.renderImage({ href: viewedImagePath, alt: null, title: null })}
              </View>
            ) : null}
            <FilePreviewGallery
              value={outputImages.map((resource) => ({
                kind: "image",
                environmentId: props.environmentId,
                resource,
              }))}
            >
              {outputImages.map((resource) => (
                <View key={resource.index} className="pb-1.5">
                  <ThreadMarkdownImage
                    environmentId={props.environmentId}
                    resource={resource}
                    alt={null}
                    onPressPreview={props.onPressPreview}
                  />
                </View>
              ))}
            </FilePreviewGallery>
            <ScrollView
              nestedScrollEnabled
              directionalLockEnabled
              showsVerticalScrollIndicator
              className="max-h-60"
              contentContainerStyle={{ paddingRight: 8 }}
            >
              {reasoning ? (
                <ThoughtTranslationBlock
                  text={reasoning.text}
                  isStreaming={row.live === true || row.lifecycleStatus === "inProgress"}
                  environmentId={props.environmentId}
                  originalNode={props.renderReasoning(reasoning.text)}
                  onPressSourcePath={props.onPressSourcePath}
                />
              ) : call ? (
                <ToolCallDetailBody
                  call={call}
                  isReplTool={
                    shownItem.type === "dynamic_tool" && isJavaScriptReplTool(shownItem.toolName)
                  }
                  textColor={codeCardText}
                  mutedColor={codeCardMuted}
                  codeTheme={codeCardTheme}
                />
              ) : fullDetail ? (
                <Text
                  selectable
                  className="font-mono text-xs leading-normal"
                  style={{ color: codeCardText }}
                >
                  {isJsonToolText(fullDetail) ? (
                    <ToolCodeText code={fullDetail} language="json" theme={codeCardTheme} />
                  ) : (
                    fullDetail
                  )}
                </Text>
              ) : null}
              {fetchedOutput ? (
                <Text
                  selectable
                  className={cn(
                    "font-mono text-xs leading-normal",
                    (!call || call.command || call.args || call.argsText) && "mt-1.5",
                  )}
                  style={{ color: codeCardMuted }}
                >
                  {isJsonToolText(fetchedOutput) ? (
                    <ToolCodeText code={fetchedOutput} language="json" theme={codeCardTheme} />
                  ) : (
                    fetchedOutput
                  )}
                </Text>
              ) : null}
              {streamsOutput || (isCodeTracePanel && traceHeaderLabel) ? null : exitLine}
            </ScrollView>
            {streamsOutput ? (
              <>
                <ThreadCommandOutput
                  environmentId={props.environmentId}
                  threadId={row.projectedItem.sourceThreadId}
                  itemId={row.projectedItem.sourceItemId}
                  themeAppearance={codeCardTheme}
                />
                {isCodeTracePanel && traceHeaderLabel ? null : exitLine}
              </>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
};

export function ThreadWorkGroupToggle(props: {
  readonly environmentId: EnvironmentId;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly expanded: boolean;
  readonly hiddenCount: number;
  readonly iconSubtleColor: import("react-native").ColorValue;
  readonly summary: string;
  readonly summaryKind: ToolGroupSummaryKind;
  readonly summaryToolIcon?: "browser" | "device" | "t3-code" | "pull-request" | "brain";
  readonly themeAppearance: "light" | "dark";
  readonly toolSurface?: import("@t3tools/contracts").ToolActivitySurface;
  readonly toolIcon?: ToolActivityIcon;
  readonly hasFailure: boolean;
  readonly shimmer: boolean;
  readonly thought?: string | undefined;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const pullRequestsEnabled = useThreadOptionalFeature(props.environmentId, "pullRequestsEnabled");
  const statusLabel = props.hasFailure
    ? gt("{preview}, tool call failed", { preview: props.summary })
    : props.summary;
  const accessibilityLabel = props.thought ? `${props.thought} ${statusLabel}` : statusLabel;
  const icon =
    (pullRequestsEnabled ? props.summaryToolIcon : undefined) ??
    (pullRequestsEnabled ? null : props.summaryKind === "pull-request" ? "t3-code" : undefined) ??
    (props.toolSurface
      ? workRowSymbolName(props.toolSurface)
      : toolGroupSummarySymbolName(props.summaryKind));

  return (
    <WorkLogBlock layout="group-header">
      {props.thought ? (
        <Pressable
          accessible={false}
          onPress={props.onToggle}
          className="flex-row items-start gap-1.5 rounded-md px-0.5 active:bg-subtle"
        >
          <WorkLogIconSlot>
            <WorkLogIcon icon="brain" color={props.iconSubtleColor} />
          </WorkLogIconSlot>
          <Text
            selectable={false}
            numberOfLines={4}
            ellipsizeMode="tail"
            className="min-w-0 flex-1 py-0.5 text-sm text-foreground-muted"
          >
            {props.thought}
          </Text>
        </Pressable>
      ) : null}
      <View className="flex-row items-center">
        <View className="min-w-0 flex-1">
          <WorkLogPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: props.expanded }}
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={
              props.expanded
                ? gt(
                    "{count, plural, one {Double tap to hide {count} tool call.} other {Double tap to hide {count} tool calls.}}",
                    { count: props.hiddenCount },
                  )
                : gt(
                    "{count, plural, one {Double tap to show {count} tool call.} other {Double tap to show {count} tool calls.}}",
                    { count: props.hiddenCount },
                  )
            }
            onPress={() => {
              void Haptics.selectionAsync();
              props.onToggle();
            }}
            rowSizing={props.rowSizing}
          >
            {props.shimmer && !props.hasFailure ? (
              <ShimmeringWorkContent
                environmentId={props.environmentId}
                icon={icon}
                iconSubtleColor={props.iconSubtleColor}
                label={props.summary}
                showIcon
                themeAppearance={props.themeAppearance}
                toolIcon={props.toolIcon}
              />
            ) : (
              <>
                <WorkLogIconSlot>
                  {props.hasFailure ? (
                    <SymbolView
                      name="exclamationmark.circle"
                      size={14}
                      tintColorClassName="accent-danger-foreground"
                      type="monochrome"
                    />
                  ) : !props.expanded ? (
                    <NeutralStatusMark kind="done" appearance={props.themeAppearance} size={14} />
                  ) : (
                    <ToolActivityIconView
                      environmentId={props.environmentId}
                      icon={props.toolIcon}
                      fallback={icon}
                      fallbackColor={props.iconSubtleColor}
                      themeAppearance={props.themeAppearance}
                    />
                  )}
                </WorkLogIconSlot>
                <WorkLogLabel>{props.summary}</WorkLogLabel>
              </>
            )}
            <ThreadDisclosureChevron
              expanded={props.expanded}
              collapsedDirection="down"
              size={11}
              tintColor={props.iconSubtleColor}
            />
          </WorkLogPressable>
        </View>
      </View>
    </WorkLogBlock>
  );
}

export function ThreadThinkingRow(props: {
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly iconSubtleColor: ColorValue;
  readonly label?: string;
  /** Replaces "Thinking" while the provider has not started a turn. */
  readonly providerStartingLabel?: string | undefined;
  /** The starting provider, whose logo replaces the thinking icon. */
  readonly providerStartingDriver?: string | undefined;
}) {
  const gt = useGT();
  const label = props.providerStartingLabel ?? props.label ?? gt("Thinking");
  const driver = props.providerStartingDriver;
  return (
    <View
      accessible
      accessibilityLabel={label}
      className="-mx-1 min-h-8 flex-row items-center px-1.5 py-0"
      style={{ minHeight: props.rowSizing.estimatedRowHeight }}
    >
      <ShimmeringWorkContent
        compact
        icon="brain"
        iconNode={
          driver === undefined ? undefined : (
            <View style={{ opacity: 0.7 }}>
              <ProviderIcon provider={driver} size={14} />
            </View>
          )
        }
        iconSubtleColor={props.iconSubtleColor}
        label={label}
        showIcon
      />
    </View>
  );
}

function ToolActivityIconView(props: {
  readonly environmentId: EnvironmentId;
  readonly icon?: ToolActivityIcon;
  readonly fallback: WorkContentIcon;
  readonly fallbackColor: ColorValue;
  readonly themeAppearance: "light" | "dark";
}) {
  if (!props.icon) {
    return <WorkLogIcon icon={props.fallback} color={props.fallbackColor} />;
  }
  if (props.icon._tag === "website") {
    const source = toolActivityFaviconUrl(props.icon, props.themeAppearance, 32);
    return source ? (
      <ToolActivityImage
        key={source}
        source={source}
        fallback={props.fallback}
        color={props.fallbackColor}
        themeAppearance={props.themeAppearance}
      />
    ) : (
      <WorkLogIcon icon={props.fallback} color={props.fallbackColor} />
    );
  }
  if (props.icon._tag === "themed-logo") {
    const source =
      props.themeAppearance === "dark"
        ? (props.icon.logoUrlDark ?? props.icon.logoUrl)
        : props.icon.logoUrl;
    return (
      <ToolActivityImage
        key={source}
        source={source}
        fallback={props.fallback}
        color={props.fallbackColor}
        themeAppearance={props.themeAppearance}
      />
    );
  }
  return (
    <NativeAppToolActivityIcon
      environmentId={props.environmentId}
      app={props.icon.app}
      fallback={props.fallback}
      color={props.fallbackColor}
      themeAppearance={props.themeAppearance}
    />
  );
}

function NativeAppToolActivityIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly app: Extract<ToolActivityIcon, { readonly _tag: "native-app" }>["app"];
  readonly fallback: WorkContentIcon;
  readonly color: ColorValue;
  readonly themeAppearance: "light" | "dark";
}) {
  const source = useAssetUrl(props.environmentId, {
    _tag: "native-app-icon",
    app: props.app,
  });
  return source ? (
    <ToolActivityImage
      key={source}
      source={source}
      fallback={props.fallback}
      color={props.color}
      themeAppearance={props.themeAppearance}
    />
  ) : (
    <WorkLogIcon icon={props.fallback} color={props.color} />
  );
}

function ToolActivityImage(props: {
  readonly source: string;
  readonly fallback: WorkContentIcon;
  readonly color: ColorValue;
  readonly themeAppearance: "light" | "dark";
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <View className="h-4 w-4 items-center justify-center overflow-hidden rounded-[3px] bg-screen">
      {!loaded || failed ? <WorkLogIcon icon={props.fallback} color={props.color} /> : null}
      {!failed ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            props.themeAppearance === "light" ? { filter: [{ brightness: 0.7 }] } : undefined,
          ]}
        >
          <Image
            source={props.source}
            cachePolicy="memory-disk"
            contentFit="contain"
            style={[
              StyleSheet.absoluteFill,
              { opacity: loaded ? (props.themeAppearance === "dark" ? 0.7 : 1) : 0 },
            ]}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        </View>
      ) : null}
    </View>
  );
}

function toolGroupSummarySymbolName(kind: ToolGroupSummaryKind): AppSymbolName {
  switch (kind) {
    case "pull-request":
    case "link-pr":
    case "unlink-pr":
    case "list-prs":
    case "watch-pr":
    case "unwatch-pr":
      return PullRequestGlyph.pullRequest;
    case "read":
      return { ios: "eye", android: "visibility" };
    case "edit":
      return { ios: "square.and.pencil", android: "edit" };
    case "thread-create":
      return { ios: "bubble.left", android: "chat" };
    case "command":
      return { ios: "terminal", android: "terminal" };
    case "device":
      return { ios: "iphone", android: "smartphone" };
    case "browser":
    case "search":
      return { ios: "globe", android: "public" };
    case "code-search":
      return "magnifyingglass";
    case "other":
      return { ios: "wrench", android: "build" };
    case "reasoning":
      return { ios: "brain", android: "psychology" };
    case "agent-tool":
      return "robot";
    case "tone-tool":
      return { ios: "bolt", android: "bolt" };
    case "dynamic-tool":
    case "update":
    case "mixed":
      return { ios: "hammer", android: "construction" };
  }
}
