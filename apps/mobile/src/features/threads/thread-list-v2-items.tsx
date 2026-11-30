import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import * as Dialog from "../../components/ui/Dialog";
import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_V2_MONO_FONT as MONO_FONT,
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDERS,
  selectedThreadRowColors,
  getThreadListV2NewBranchMenuTitle,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import type { ThreadMoveDestination } from "./threadOrder";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
} from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type EnvironmentMachineKind,
} from "@t3tools/contracts";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type { MenuAction } from "@react-native-menu/menu";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
} from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  Text as RNText,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import { AssistantAvatarSvg, resolveAssistantVisual } from "../../custom";
import { usePaneRole } from "../../components/ui/Pane";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useNowAfter } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../native/v5-workspace-context";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  pendingDraftBranchNeedsRefs,
  resolvePendingDraftBranch,
} from "../../state/pending-new-tasks-model";
import { useBranches } from "../../state/queries";
import { useNewTaskProjectDefaults } from "./use-new-task-project-defaults";
import {
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { useThreadPr } from "../../state/use-thread-pr";
import { useSwipeRowDormant } from "../home/swipe-row-activation";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import { threadCanArchive } from "../home/threadArchive";
import { useCanShareWithGuest } from "./useCanShareWithGuest";
import {
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
  threadHasUnseenCompletion,
  resolveThreadListV2RowStatus,
  resolveThreadListV2Status,
  resolveThreadListV2ProviderDrivers,
  resolveThreadListV2SwipeActions,
  layoutThreadListV2RowMenuActions,
  threadListV2RowAccessibilityLabel,
  type ThreadListV2Status,
} from "./threadListV2";
import { QueuedMessageIcon } from "./queued-message-icon";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

const PROJECT_AVATAR_TINTS = [
  {
    lightBg: "rgba(99, 102, 241, 0.12)",
    darkBg: "rgba(129, 140, 248, 0.18)",
    lightBorder: "rgba(99, 102, 241, 0.2)",
    darkBorder: "rgba(129, 140, 248, 0.28)",
    lightIcon: "#4F46E5",
    darkIcon: "#A5B4FC",
  },
  {
    lightBg: "rgba(14, 165, 233, 0.12)",
    darkBg: "rgba(56, 189, 248, 0.18)",
    lightBorder: "rgba(14, 165, 233, 0.2)",
    darkBorder: "rgba(56, 189, 248, 0.28)",
    lightIcon: "#0284C7",
    darkIcon: "#7DD3FC",
  },
  {
    lightBg: "rgba(20, 184, 166, 0.12)",
    darkBg: "rgba(45, 212, 191, 0.18)",
    lightBorder: "rgba(20, 184, 166, 0.2)",
    darkBorder: "rgba(45, 212, 191, 0.28)",
    lightIcon: "#0D9488",
    darkIcon: "#5EEAD4",
  },
  {
    lightBg: "rgba(245, 158, 11, 0.13)",
    darkBg: "rgba(251, 191, 36, 0.18)",
    lightBorder: "rgba(245, 158, 11, 0.22)",
    darkBorder: "rgba(251, 191, 36, 0.28)",
    lightIcon: "#B45309",
    darkIcon: "#FCD34D",
  },
  {
    lightBg: "rgba(236, 72, 153, 0.11)",
    darkBg: "rgba(244, 114, 182, 0.18)",
    lightBorder: "rgba(236, 72, 153, 0.2)",
    darkBorder: "rgba(244, 114, 182, 0.28)",
    lightIcon: "#BE185D",
    darkIcon: "#F9A8D4",
  },
  {
    lightBg: "rgba(139, 92, 246, 0.12)",
    darkBg: "rgba(167, 139, 250, 0.18)",
    lightBorder: "rgba(139, 92, 246, 0.2)",
    darkBorder: "rgba(167, 139, 250, 0.28)",
    lightIcon: "#7C3AED",
    darkIcon: "#C4B5FD",
  },
] as const;

function pickAvatarTint(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PROJECT_AVATAR_TINTS[hash % PROJECT_AVATAR_TINTS.length]!;
}

function isScratchOrNoProject(project: EnvironmentProject | null): boolean {
  return project === null || project.isScratch === true || project.title === "No project";
}

function hexWithAlpha(hex: string, alpha: number): string {
  const cleaned = hex.replace("#", "");
  if (cleaned.length !== 6) return hex;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function shouldRunWorkingPulseAnimation(input: {
  readonly isFocused: boolean;
  readonly appActive: boolean;
  readonly reducedMotion: boolean;
  readonly tabActive?: boolean | undefined;
}): boolean {
  return input.isFocused && input.appActive && !input.reducedMotion && input.tabActive !== false;
}

const WorkingPulseIndicator = memo(function WorkingPulseIndicator(props: {
  readonly isDark: boolean;
  readonly ringBorderColor: string;
}) {
  const focused = useIsFocused();
  const inSidebar = usePaneRole() === "sidebar";
  const primaryColumn = useContext(NativePrimaryColumnContext);
  const tabActive = useContext(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const isFocused = primaryColumn ? primaryColumn.presented : focused || inSidebar;
  const shouldAnimate = shouldRunWorkingPulseAnimation({
    isFocused,
    appActive,
    reducedMotion,
    tabActive,
  });
  // Native-driver Animated.loop avoids Reanimated per-frame shadow-tree commits while commit pausing is disabled.
  const pulse = useAnimatedValue(0, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native-driver Animated.loop pulse while visible and active, stopping immediately on blur or background
  useEffect(() => {
    pulse.setValue(0);
    if (!shouldAnimate) return;
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(0);
    };
  }, [pulse, shouldAnimate]);

  const ringScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.95],
  });
  const ringOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.62, 0],
  });

  const dotColor = props.isDark ? "#34D399" : "#10B981";

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        right: -2,
        bottom: -2,
        width: 12,
        height: 12,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {shouldAnimate ? (
        <Animated.View
          style={{
            position: "absolute",
            width: 10,
            height: 10,
            borderRadius: 999,
            backgroundColor: dotColor,
            opacity: ringOpacity,
            transform: [{ scale: ringScale }],
          }}
        />
      ) : reducedMotion ? (
        <View
          style={{
            position: "absolute",
            width: 10,
            height: 10,
            borderRadius: 999,
            backgroundColor: dotColor,
            opacity: 0.32,
            transform: [{ scale: 1.35 }],
          }}
        />
      ) : null}
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 999,
          backgroundColor: dotColor,
          borderWidth: 1.75,
          borderColor: props.ringBorderColor,
        }}
      />
    </View>
  );
});

const ThreadRowAvatar = memo(function ThreadRowAvatar(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject | null;
  readonly status: ThreadListV2Status;
  readonly slim?: boolean;
  readonly selected: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly surfaceColor: string;
}) {
  const isDark = props.appearance === "dark";
  const slim = props.slim === true;
  const size = slim ? 28 : 36;
  const borderRadius = slim ? 9 : 12;
  const isWorking = props.status === "working";
  const assistantProfile = props.thread.assistantProfile;
  const isAssistantConversation = props.thread.assistantConversationOf !== undefined;
  const isDelegated = props.thread.delegatedFrom != null;
  const hasRealProject = !isScratchOrNoProject(props.project);
  const workingAvatarBorderColor = isDark ? "rgba(52, 211, 153, 0.36)" : "rgba(16, 185, 129, 0.34)";

  let backgroundColor: string;
  let borderColor: string;
  let content: React.ReactNode;

  if (assistantProfile !== undefined) {
    const preset = assistantProfile.kind === "butler" ? "butler" : assistantProfile.preset;
    const visual = resolveAssistantVisual(preset, props.thread.id);
    const primaryHex = (isDark ? visual.palette.dark : visual.palette.light)[0];
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.16)"
      : hexWithAlpha(primaryHex, isDark ? 0.2 : 0.14);
    borderColor = isWorking
      ? workingAvatarBorderColor
      : hexWithAlpha(primaryHex, isDark ? 0.3 : 0.22);
    content = (
      <AssistantAvatarSvg
        preset={preset}
        seed={props.thread.id}
        size={slim ? 20 : 25}
        mood={props.status === "failed" ? "error" : "idle"}
        appearance={props.appearance}
      />
    );
  } else if (isAssistantConversation) {
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.16)"
      : isDark
        ? "rgba(167, 139, 250, 0.2)"
        : "rgba(124, 58, 237, 0.12)";
    borderColor = isWorking
      ? workingAvatarBorderColor
      : isDark
        ? "rgba(167, 139, 250, 0.3)"
        : "rgba(124, 58, 237, 0.22)";
    content = (
      <SymbolView
        name="robot"
        size={slim ? 14 : 18}
        tintColor={props.selected ? "#FFFFFF" : isDark ? "#C4B5FD" : "#7C3AED"}
        type="monochrome"
      />
    );
  } else if (hasRealProject && props.project !== null) {
    const tint = pickAvatarTint(props.project.title);
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.16)"
      : isWorking
        ? isDark
          ? "rgba(16, 185, 129, 0.15)"
          : "rgba(16, 185, 129, 0.11)"
        : isDark
          ? tint.darkBg
          : tint.lightBg;
    borderColor = isWorking
      ? workingAvatarBorderColor
      : isDark
        ? tint.darkBorder
        : tint.lightBorder;
    content = (
      <View style={slim ? { opacity: 0.72 } : undefined}>
        <ProjectFavicon
          environmentId={props.thread.environmentId}
          faviconPath={props.project.faviconPath}
          projectIcon={props.project.projectIcon}
          size={slim ? 16 : 20}
          projectTitle={props.project.title}
          workspaceRoot={props.project.workspaceRoot}
        />
      </View>
    );
  } else if (isDelegated) {
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.16)"
      : isDark
        ? "rgba(251, 191, 36, 0.18)"
        : "rgba(217, 119, 6, 0.12)";
    borderColor = isWorking
      ? workingAvatarBorderColor
      : isDark
        ? "rgba(251, 191, 36, 0.3)"
        : "rgba(217, 119, 6, 0.22)";
    content = (
      <SymbolView
        name="bolt.circle"
        size={slim ? 15 : 18}
        tintColor={props.selected ? "#FFFFFF" : isDark ? "#FCD34D" : "#D97706"}
        type="monochrome"
      />
    );
  } else {
    const tint = pickAvatarTint(props.thread.id);
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.16)"
      : isWorking
        ? isDark
          ? "rgba(16, 185, 129, 0.16)"
          : "rgba(16, 185, 129, 0.12)"
        : isDark
          ? tint.darkBg
          : tint.lightBg;
    borderColor = isWorking
      ? workingAvatarBorderColor
      : isDark
        ? tint.darkBorder
        : tint.lightBorder;
    content = (
      <SymbolView
        name="text.bubble"
        size={slim ? 14 : 17}
        tintColor={
          props.selected
            ? "#FFFFFF"
            : isWorking
              ? isDark
                ? "#34D399"
                : "#059669"
              : isDark
                ? tint.darkIcon
                : tint.lightIcon
        }
        type="monochrome"
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius,
        backgroundColor,
        borderColor,
        borderWidth: 1,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        flexShrink: 0,
      }}
    >
      {content}
      {isWorking && !slim ? (
        <WorkingPulseIndicator isDark={isDark} ringBorderColor={props.surfaceColor} />
      ) : null}
    </View>
  );
});

interface StatusLabel {
  // Null when the icon and timer carry the status on their own.
  readonly label: string | null;
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
}
const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadListV2Status, StatusLabel>> = {
  approval: {
    label: msg("Approval", { $context: "thread status, waiting for approval" }),
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  input: {
    label: msg("Input", { $context: "thread status, waiting for user input" }),
    icon: "questionmark.bubble",
    className: "text-adaptive-indigo-600-300",
    iconTintClassName: "accent-adaptive-indigo-600-300",
  },
  request: {
    label: msg("Request", { $context: "thread status, a guest request is waiting" }),
    icon: "person.crop.circle",
    className: "text-adaptive-fuchsia-600-300",
    iconTintClassName: "accent-adaptive-fuchsia-600-300",
  },
  working: {
    label: null,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  waiting: {
    label: null,
    icon: "circle.dashed.inset.filled",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  failed: {
    label: msg("Failed", { $context: "thread status" }),
    icon: "exclamationmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
  },
  limited: {
    label: msg("Limited", { $context: "thread status, usage limit reached" }),
    icon: "exclamationmark.circle",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
};
const DONE_STATUS_LABEL: StatusLabel = {
  label: msg("Done", { $context: "thread status, turn finished" }),
  icon: "checkmark.circle",
  className: "text-adaptive-emerald-700-300",
  iconTintClassName: "accent-adaptive-emerald-700-300",
};

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
} as const;

function ThreadListV2Duration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly leadingSpace: boolean;
}) {
  const messages = useMessages();
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const nowMs = useVisibleSecondClock(Number.isFinite(startedAtMs));
  if (!Number.isFinite(startedAtMs)) return null;
  return (
    <>
      {props.leadingSpace ? " " : null}
      <RNText style={TABULAR_DURATION_STYLE}>
        {formatWorkingDurationLabel(
          toServerClock(props.environmentId, nowMs) - startedAtMs,
          messages,
        )}
      </RNText>
    </>
  );
}

const CARD_MENU_ACTIONS: MenuAction[] = [
  { id: "settle", title: msg("Settle", { $context: "verb, thread action" }), image: "checkmark" },
  {
    id: "delete",
    title: msg("Delete", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

const SLIM_MENU_ACTIONS: MenuAction[] = [
  {
    id: "unsettle",
    title: msg("Un-settle", { $context: "verb, thread action" }),
    image: "arrow.uturn.backward",
  },
  {
    id: "delete",
    title: msg("Delete", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

const SNOOZED_MENU_ACTIONS: MenuAction[] = [
  { id: "unsnooze", title: msg("Wake thread"), image: "clock" },
  {
    id: "delete",
    title: msg("Delete", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

const LEGACY_MENU_ACTIONS: MenuAction[] = [
  {
    id: "archive",
    title: msg("Archive", { $context: "verb, thread action" }),
    image: "archivebox",
  },
  {
    id: "delete",
    title: msg("Delete", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

function ThreadListV2Section(props: {
  readonly label: string;
  readonly badgeCount?: number;
  readonly pane?: "screen" | "sidebar";
  readonly tone?: "default" | "working" | "snoozed";
  readonly disclosure?: {
    readonly expanded: boolean;
    readonly disabled?: boolean;
    readonly onToggle: () => void;
    readonly accessibilityLabel: string;
    readonly accessibilityHint: string;
  };
}) {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const sidebarPane = props.pane === "sidebar";
  const isRainyWindow = !sidebarPane && themeId === "rainy-window";
  const working = props.tone === "working";
  const snoozed = props.tone === "snoozed";
  const className = cn(
    "mb-1.5 flex-row items-center gap-2",
    working ? "mt-2" : "mt-4",
    sidebarPane ? "px-3" : "px-4",
  );
  const dividerColor = working
    ? isDark
      ? "rgba(52, 211, 153, 0.22)"
      : "rgba(16, 185, 129, 0.2)"
    : isRainyWindow
      ? isDark
        ? "rgba(170, 184, 232, 0.17)"
        : "rgba(120, 108, 92, 0.16)"
      : undefined;
  const content = (
    <>
      {working ? (
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 999,
            backgroundColor: isDark ? "#34D399" : "#10B981",
          }}
        />
      ) : null}
      <Text
        className={cn(
          "text-xs",
          working ? "font-t3-semibold" : "font-t3-medium",
          working
            ? "text-adaptive-emerald-700-300"
            : sidebarPane
              ? "text-drawer-foreground-muted"
              : snoozed
                ? "text-foreground-secondary"
                : "text-foreground-muted",
        )}
      >
        {props.label}
      </Text>
      {props.badgeCount !== undefined ? (
        <View
          className="rounded-full px-1.5 py-0.5"
          style={{
            backgroundColor: working
              ? isDark
                ? "rgba(16, 185, 129, 0.18)"
                : "rgba(16, 185, 129, 0.13)"
              : isRainyWindow
                ? isDark
                  ? "rgba(170, 184, 232, 0.15)"
                  : "rgba(120, 108, 92, 0.11)"
                : isDark
                  ? "rgba(255, 255, 255, 0.08)"
                  : "rgba(0, 0, 0, 0.06)",
          }}
        >
          <Text
            className={cn(
              "text-2xs font-t3-semibold tabular-nums",
              working
                ? "text-adaptive-emerald-700-300"
                : sidebarPane
                  ? "text-drawer-foreground-muted"
                  : "text-foreground-muted",
            )}
          >
            {props.badgeCount}
          </Text>
        </View>
      ) : null}
      <View
        className={cn(
          "h-px flex-1",
          dividerColor === undefined &&
            (snoozed ? "bg-primary/20" : sidebarPane ? "bg-drawer-border" : "bg-border"),
        )}
        style={dividerColor !== undefined ? { backgroundColor: dividerColor } : undefined}
      />
      {props.disclosure ? (
        <SymbolView
          name="chevron.down"
          size={10}
          tintColorClassName={
            working
              ? "accent-adaptive-emerald-700-300"
              : sidebarPane
                ? "accent-drawer-foreground-muted"
                : snoozed
                  ? "accent-icon-muted"
                  : "accent-foreground-muted"
          }
          type="monochrome"
          style={{ transform: [{ rotate: props.disclosure.expanded ? "180deg" : "0deg" }] }}
        />
      ) : null}
    </>
  );

  return props.disclosure ? (
    <Pressable
      accessibilityHint={props.disclosure.accessibilityHint}
      accessibilityLabel={props.disclosure.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{
        disabled: props.disclosure.disabled,
        expanded: props.disclosure.expanded,
      }}
      className={className}
      disabled={props.disclosure.disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        props.disclosure?.onToggle();
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {content}
    </Pressable>
  ) : (
    <View className={className}>{content}</View>
  );
}

const ThreadListV2SectionDivider = memo(function ThreadListV2SectionDivider(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
}) {
  return <ThreadListV2Section {...props} />;
});

type ThreadListV2ShelfHeaderProps = {
  readonly count: number;
  readonly disabled?: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly pane?: "screen" | "sidebar";
};

const TRIAGE_MENU_ACTION_IDS = new Set(["settle", "snooze", "unsettle", "unsnooze"]);

const SHELF_COPY = {
  working: {
    label: msg("Working", { $context: "thread list section" }),
    count: msg("{count, plural, one {{count} working thread} other {{count} working threads}}"),
    collapse: msg("Collapses the working threads."),
    expand: msg("Expands the working threads."),
  },
  snoozed: {
    label: msg("Snoozed", { $context: "thread list section" }),
    count: msg("{count, plural, one {{count} snoozed thread} other {{count} snoozed threads}}"),
    collapse: msg("Collapses the snoozed threads."),
    expand: msg("Expands the snoozed threads."),
  },
  settled: {
    label: msg("Settled", { $context: "thread list section" }),
    count: msg("{count, plural, one {{count} settled thread} other {{count} settled threads}}"),
    collapse: msg("Collapses the settled threads."),
    expand: msg("Expands the settled threads."),
  },
} as const;

function ThreadListV2ShelfHeader(
  props: ThreadListV2ShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = m(copy.label);
  return (
    <ThreadListV2Section
      label={label}
      badgeCount={props.kind === "working" || !props.expanded ? props.count : undefined}
      pane={props.pane}
      tone={props.kind === "working" ? "working" : props.kind === "snoozed" ? "snoozed" : "default"}
      disclosure={{
        expanded: props.expanded,
        disabled: props.disabled,
        onToggle: props.onToggle,
        accessibilityLabel: m(copy.count, { count: props.count }),
        accessibilityHint: m(props.expanded ? copy.collapse : copy.expand),
      }}
    />
  );
}

export const ThreadListV2WorkingShelfHeader = memo(function ThreadListV2WorkingShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="working" />;
});

export const ThreadListV2SnoozedShelfHeader = memo(function ThreadListV2SnoozedShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="snoozed" />;
});

export const ThreadListV2SettledShelfHeader = memo(function ThreadListV2SettledShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="settled" />;
});

export const ThreadListV2ShowMoreRow = memo(function ThreadListV2ShowMoreRow(props: {
  readonly pane?: "screen" | "sidebar";
  readonly hiddenCount: number;
  /** Older settled threads are loading, or their last read failed. */
  readonly state?: "loading" | "failed";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = props.pane !== "sidebar" && themeId === "rainy-window";
  const isDark = themeAppearance === "dark";
  const label =
    props.state === "loading"
      ? gt("Loading", { $context: "older threads are loading" })
      : props.state === "failed"
        ? gt("Could not load older threads. Retry")
        : gt(
            "{count, plural, one {Show more ({count} settled hidden)} other {Show more ({count} settled hidden)}}",
            { count: props.hiddenCount },
          );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.state === undefined
          ? gt(
              "{count, plural, one {Show {count} more settled threads} other {Show {count} more settled threads}}",
              {
                count: Math.min(props.hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT),
              },
            )
          : label
      }
      disabled={props.state === "loading"}
      onPress={props.onPress}
      className={cn(
        "mt-2 items-center rounded-[18px] border border-dashed py-2.5",
        props.pane === "sidebar" ? "mx-3 border-drawer-border" : "mx-4 border-border",
      )}
      style={({ pressed }) => ({
        opacity: pressed ? 0.65 : 1,
        ...(isRainyWindow
          ? {
              backgroundColor: isDark ? "rgba(22, 26, 52, 0.58)" : "rgba(250, 247, 241, 0.68)",
              borderColor: isDark ? "rgba(170, 184, 232, 0.17)" : "rgba(120, 108, 92, 0.18)",
            }
          : {}),
      })}
    >
      <Text
        className={
          props.pane === "sidebar"
            ? "text-xs font-t3-medium text-drawer-foreground-muted"
            : "text-xs font-t3-medium text-foreground-muted"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
});

const PENDING_TASK_MENU_ACTIONS: MenuAction[] = [
  {
    id: "delete",
    title: msg("Delete", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

const DRAFT_TASK_MENU_ACTIONS: MenuAction[] = [
  {
    id: "delete",
    title: msg("Discard", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

export const ThreadListV2PendingRow = memo(function ThreadListV2PendingRow(props: {
  readonly pendingTask: PendingNewTask;
  readonly selected?: boolean;
  readonly project: EnvironmentProject | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane?: "screen" | "sidebar";
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider?: boolean;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly fullSwipeWidth?: number;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const { pendingTask, onSelectPendingTask, onDeletePendingTask } = props;
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const metadataTypography = useScaledTextRole("label");
  const machineIconSize = metadataTypography.fontSize * fontScale;
  const dormant = useSwipeRowDormant(props.activationKey);
  const theme = useUniwindTheme();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected ?? false;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected, {
    themeId,
    themeAppearance,
    variant: "card",
  });
  const gt = useGT();
  const m = useMessages();
  const isDraft = pendingTask.kind === "draft";
  const deleteLabel = isDraft
    ? gt("Discard", { $context: "verb, thread action" })
    : gt("Delete", { $context: "verb, thread action" });
  const handleDelete = useCallback(
    () => onDeletePendingTask(pendingTask),
    [onDeletePendingTask, pendingTask],
  );
  const deleteAction = useMemo(
    () => ({
      accessibilityLabel: isDraft
        ? gt("Discard {title}", { title: pendingTask.title })
        : gt("Delete {title}", { title: pendingTask.title }),
      destructive: true,
      icon: "trash" as const,
      label: deleteLabel,
      onPress: handleDelete,
    }),
    [deleteLabel, gt, handleDelete, isDraft, pendingTask.title],
  );
  const projectCwd = props.project?.workspaceRoot || null;
  // Drafts only; the reads are shared per-project atoms, and queued rows skip them.
  const projectDefaults = useNewTaskProjectDefaults(isDraft ? props.project : null);
  const draftDefaults = {
    canChooseWorkspace: !projectDefaults.isScratch,
    defaultMode: projectDefaults.defaultWorkspaceMode,
    defaultModeSettled: projectDefaults.defaultWorkspaceModeSettled,
  };
  const draftBranchRefs = useBranches({
    environmentId: pendingTask.environmentId,
    cwd:
      isDraft && pendingDraftBranchNeedsRefs(pendingTask.draft, draftDefaults) ? projectCwd : null,
  });
  const branch = isDraft
    ? resolvePendingDraftBranch({
        draft: pendingTask.draft,
        defaults: draftDefaults,
        isGitRepo: draftBranchRefs.data?.isRepo ?? true,
        branches: draftBranchRefs.data?.refs ?? [],
        projectCwd,
      })
    : pendingTask.branch;

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "delete") onDeletePendingTask(pendingTask);
    },
    [onDeletePendingTask, pendingTask],
  );

  const hasRealProject = !isScratchOrNoProject(props.project);
  const projectLabel =
    hasRealProject && props.project !== null ? props.project.title : gt("No project");
  const rowContent = (
    <View className="flex-row items-center gap-3">
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 12,
          backgroundColor: selected
            ? "rgba(255, 255, 255, 0.16)"
            : isDark
              ? "rgba(251, 191, 36, 0.18)"
              : "rgba(245, 158, 11, 0.13)",
          borderColor: isDark ? "rgba(251, 191, 36, 0.3)" : "rgba(245, 158, 11, 0.24)",
          borderWidth: 1,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {hasRealProject && props.project !== null ? (
          <ProjectFavicon
            environmentId={pendingTask.environmentId}
            faviconPath={props.project.faviconPath}
            projectIcon={props.project.projectIcon}
            size={20}
            projectTitle={props.project.title}
            workspaceRoot={props.project.workspaceRoot}
          />
        ) : (
          <SymbolView
            name={isDraft ? "square.and.pencil" : "clock"}
            size={17}
            tintColor={selected ? "#FFFFFF" : isDark ? "#FCD34D" : "#D97706"}
            type="monochrome"
          />
        )}
      </View>
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-2">
          <Text
            className={cn(
              "flex-1 text-[15px] font-t3-semibold",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : rowAppearance.foregroundClassName,
            )}
            numberOfLines={1}
          >
            {pendingTask.title}
          </Text>
          <View
            className="shrink-0 flex-row items-center gap-1 rounded-full px-2 py-0.5"
            style={{
              backgroundColor: selected
                ? "rgba(255, 255, 255, 0.18)"
                : isDark
                  ? "rgba(251, 191, 36, 0.18)"
                  : "rgba(245, 158, 11, 0.14)",
            }}
          >
            <SymbolView
              name={isDraft ? "square.and.pencil" : "clock"}
              size={11}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.iconTintClassName
                  : "accent-adaptive-amber-700-300"
              }
              type="monochrome"
              weight="semibold"
            />
            <Text
              className={cn(
                "text-2xs font-t3-semibold",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : "text-adaptive-amber-700-300",
              )}
            >
              {isDraft ? <T>Draft</T> : <T>Sends on reconnect</T>}
            </Text>
          </View>
        </View>
        <View className="mt-1.5 flex-row items-center gap-1.5">
          <Text
            className={cn(
              "shrink text-xs",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.mutedForegroundClassName,
            )}
            numberOfLines={1}
          >
            {projectLabel}
          </Text>
          {branch ? (
            <>
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                ·
              </Text>
              <Text
                className={cn(
                  "shrink text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
                numberOfLines={1}
                style={{ fontFamily: MONO_FONT }}
              >
                {branch}
              </Text>
            </>
          ) : null}
          {props.environmentLabel ? (
            <>
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                ·
              </Text>
              {props.environmentMachine ? (
                <EnvironmentMachineSymbol
                  kind={props.environmentMachine}
                  size={machineIconSize}
                  tintColorClassName={
                    selected
                      ? selectedThreadRowColors.mutedIconTintClassName
                      : rowAppearance.tertiaryIconTintClassName
                  }
                />
              ) : null}
              <Text
                className={cn(
                  "shrink text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
                numberOfLines={1}
              >
                {props.environmentLabel}
              </Text>
            </>
          ) : null}
        </View>
      </View>
    </View>
  );

  return (
    <>
      {props.showPendingDivider ? (
        <ThreadListV2SectionDivider
          label={gt("Unsent", { $context: "section of tasks not yet sent" })}
          pane={props.pane}
        />
      ) : null}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={pendingTask.key}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={deleteAction}
        secondaryAction={null}
        resetKey={pendingTask.key}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={pendingTask.title}
      >
        {() => (
          <Menu
            actions={(isDraft ? DRAFT_TASK_MENU_ACTIONS : PENDING_TASK_MENU_ACTIONS).map(
              (action) => ({
                ...action,
                title: m(action.title),
              }),
            )}
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            <RowPressable
              accessibilityHint={
                isDraft
                  ? gt("Opens the draft in the new task composer. Swipe left to discard.")
                  : gt(
                      "Sends when the environment reconnects. Opens the task for editing. Swipe left to delete.",
                    )
              }
              accessibilityLabel={pendingTask.title}
              accessibilityRole="button"
              accessibilityState={{ selected: props.selected ?? false }}
              key={pendingTask.key}
              className={rowAppearance.className}
              interactionClassName={rowAppearance.interactionClassName}
              interactionOpacity={rowAppearance.interactionOpacity}
              onPress={() => onSelectPendingTask(pendingTask)}
              style={rowAppearance.cardStyle}
            >
              {sidebarPane ? (
                rowContent
              ) : (
                <View>
                  <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{rowContent}</View>
                  {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
                    <View className="ml-5 h-px bg-border-subtle" />
                  ) : null}
                </View>
              )}
            </RowPressable>
          </Menu>
        )}
      </ThreadSwipeable>
    </>
  );
});

export const ThreadListV2Row = memo(function ThreadListV2Row(props: {
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly hasQueuedMessages?: boolean;
  readonly snoozed?: boolean;
  readonly pinned?: boolean;
  readonly wokeAt: string | null;
  readonly snoozeWakeLabelText?: string;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string;
  readonly project: EnvironmentProject | null;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane?: "screen" | "sidebar";
  readonly showActiveDivider?: boolean;
  readonly showTrailingDivider?: boolean;
  readonly selected?: boolean;
  readonly fullSwipeWidth?: number;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly onSetThreadAutoSettle: (thread: EnvironmentThreadShell, enabled: boolean) => void;
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly pinningSupported: boolean;
  readonly autoSettleOptOutSupported: boolean;
  readonly titleRegenerationSupported: boolean;
  readonly reorderSupported?: boolean;
  readonly onMoveThread?: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => void;
  readonly canMoveUp?: boolean;
  readonly canMoveDown?: boolean;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const metadataTypography = useScaledTextRole("label");
  const machineIconSize = metadataTypography.fontSize * fontScale;
  const gt = useGT();
  const m = useMessages();
  const {
    thread,
    variant,
    onSelectThread,
    onOpenThreadPullRequests,
    onDeleteThread,
    onRenameThread,
    onRegenerateThreadTitle,
    onNewThreadOnBranch,
    onSettleThread,
    onSnoozeThread,
    onUnsnoozeThread,
    onUnsettleThread,
    onArchiveThread,
    onPinThread,
    onUnpinThread,
    onSetThreadAutoSettle,
    onMoveThread,
  } = props;
  const snoozedRow = props.snoozed === true;
  const pinnedRow = props.pinned === true;
  const dormant = useSwipeRowDormant(props.activationKey);

  const selectThread = () => onSelectThread(thread);
  const { providerDrivers, providerIconUrl } = useMemo(() => {
    const provider = props.providers?.find(
      (candidate) =>
        candidate.instanceId ===
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
    );
    return {
      providerDrivers: resolveThreadListV2ProviderDrivers(thread, props.providers),
      providerIconUrl: provider?.iconUrl,
    };
  }, [thread, props.providers]);

  const providerInstance = props.providerInstance;
  const providerNameLabel = providerInstance
    ? providerInstanceNameLabel({
        provider: providerInstance.driverKind,
        iconUrl: providerIconUrl,
        displayName: providerInstance.displayName,
        showBadge: providerInstance.showBadge,
      })
    : null;
  const pr = useThreadPr(thread);
  const prBadgeLabel = pr ? resolveThreadPrBadgeAction(pr, m).accessibilityLabel : null;
  const handleOpenPullRequests = useCallback(() => {
    if (pr) onOpenThreadPullRequests(thread, pr);
  }, [onOpenThreadPullRequests, pr, thread]);

  const theme = useUniwindTheme();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const sidebarPane = props.pane === "sidebar";
  const isRainyWindow = !sidebarPane && themeId === "rainy-window";
  const selected = props.selected === true;

  const rawStatus = resolveThreadListV2Status(thread);
  const status = resolveThreadListV2RowStatus(thread);
  const isWorking = status === "working";
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected, {
    themeId,
    themeAppearance,
    isWorking: variant === "card" && isWorking,
    variant,
  });

  const isUnread = status === "ready" && threadHasUnseenCompletion(thread);
  const workingLabel = STATUS_LABEL_BY_STATUS[status];
  const showsWoke = status === "ready" && props.wokeAt !== null;
  const statusEntry =
    (status === "working" && workingLabel !== undefined && thread.goal?.status === "active"
      ? {
          ...workingLabel,
          label: msg("Goal", { $context: "thread status, working toward a goal" }),
        }
      : workingLabel) ?? (isUnread ? DONE_STATUS_LABEL : undefined);
  const statusLabel = statusEntry && {
    ...statusEntry,
    label: statusEntry.label === null ? null : m(statusEntry.label),
  };
  const pendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  const isRegeneratingTitle = thread.titleRegeneration != null;
  // List items keep marked text so they stay the same objects across a language switch.
  const timeLabel = pendingSync ? gt("Waiting to sync") : props.timeLabel && m(props.timeLabel);
  const snoozeWakeLabelText =
    props.snoozeWakeLabelText === undefined ? undefined : m(props.snoozeWakeLabelText);
  const rowAccessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: thread.title,
      variant,
      woke: showsWoke,
      // Working and waiting rows show only an icon and a duration, so name them for speech.
      statusLabel:
        statusLabel &&
        (statusLabel.label ??
          (status === "waiting"
            ? gt("Waiting", { $context: "thread status" })
            : gt("Working", { $context: "thread status" }))),
      timeLabel,
      snoozeWakeLabel: snoozedRow && !pendingSync ? snoozeWakeLabelText : undefined,
      providerNameLabel,
      hasQueuedMessages: props.hasQueuedMessages === true,
      regeneratingTitle: isRegeneratingTitle,
    },
    m,
  );

  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const handleAcknowledgeWoke = useCallback(() => {
    if (props.wokeAt === null) return;
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt: props.wokeAt },
    });
  }, [props.wokeAt, thread.environmentId, thread.id, visitThread]);
  // VoiceOver cannot focus buttons inside the accessible row.
  const rowAccessibilityActions = useMemo(
    () => [
      ...(prBadgeLabel ? [{ name: "openPullRequests", label: prBadgeLabel }] : []),
      ...(showsWoke ? [{ name: "dismissWoke", label: gt("Dismiss Woke notification") }] : []),
    ],
    [gt, prBadgeLabel, showsWoke],
  );

  const handleDelete = useCallback(() => onDeleteThread(thread), [onDeleteThread, thread]);
  const handleRename = useCallback(() => onRenameThread(thread), [onRenameThread, thread]);
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  // Until the host answers, only settle, snooze and their undo are offered: they can queue.
  const triageOnly =
    !useEnvironmentScopeDenied(thread.environmentId, AuthOrchestrationOperateScope) &&
    !canOperateThread;
  const canShareWithGuest = useCanShareWithGuest(thread.environmentId);
  const navigation = useNavigation();
  const handleRegenerateTitle = useCallback(
    () => onRegenerateThreadTitle(thread),
    [onRegenerateThreadTitle, thread],
  );
  const handleSettle = useCallback(() => onSettleThread(thread), [onSettleThread, thread]);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  // Recycling changes identity without remounting; clear local UI directly because equality may skip the render closure.
  const rowIdentity = `${thread.environmentId}:${thread.id}`;
  const [boundIdentity, setBoundIdentity] = useState(rowIdentity);
  if (boundIdentity !== rowIdentity) {
    setBoundIdentity(rowIdentity);
    setCustomSnoozeOpen(false);
  }
  const handleSnooze = useCallback(
    (snoozedUntil: string) => onSnoozeThread(thread, snoozedUntil),
    [onSnoozeThread, thread],
  );
  const handleUnsnooze = useCallback(() => onUnsnoozeThread(thread), [onUnsnoozeThread, thread]);
  const handleUnsettle = useCallback(() => onUnsettleThread(thread), [onUnsettleThread, thread]);
  const handlePin = useCallback(() => onPinThread(thread), [onPinThread, thread]);
  const handleUnpin = useCallback(() => onUnpinThread(thread), [onUnpinThread, thread]);
  const handleSetAutoSettle = useCallback(
    (enabled: boolean) => onSetThreadAutoSettle(thread, enabled),
    [onSetThreadAutoSettle, thread],
  );
  const handleMoveUp = useCallback(() => onMoveThread?.(thread, "up"), [onMoveThread, thread]);
  const handleMoveDown = useCallback(() => onMoveThread?.(thread, "down"), [onMoveThread, thread]);
  const handleArchive = useCallback(() => onArchiveThread(thread), [onArchiveThread, thread]);

  const canUnsettle = variant === "slim";
  // The gate's only time-dependent edge is the queued-turn grace window, so its
  // expiry is known without a clock: evaluate at the message's own timestamp.
  // A gate held by runtime status has no expiry, and no clock tick opens it.
  const snoozeGateExpiryMs = props.snoozeSupported
    ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
    : null;
  // The window is inclusive, so wake just past it.
  const snoozeGateNowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  const swipeActions = resolveThreadListV2SwipeActions({
    variant,
    settlementSupported: props.settlementSupported,
    snoozeSupported: props.snoozeSupported,
    snoozable: canSnooze(thread, { now: snoozeGateNow }),
    snoozed: snoozedRow,
  });
  const snoozePresets = resolveThreadListV2SnoozePresets(
    {
      secondary: swipeActions.secondary,
      now: props.snoozePresetMinute || snoozeGateNow,
      presets: props.snoozePresets,
    },
    m,
  );
  const snoozePresetActions = useMemo<MenuAction[]>(
    () => [
      ...snoozePresets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt("Custom…", { $context: "custom snooze time" }) },
    ],
    [gt, snoozePresets],
  );
  const reorderMenuItems = useMemo<MenuAction[]>(
    () =>
      props.reorderSupported === true
        ? [
            { id: "arrange", title: gt("Arrange threads…"), image: "line.3.horizontal" },
            {
              id: "move-up",
              title: gt("Move up"),
              image: "arrow.up",
              attributes: { disabled: props.canMoveUp !== true },
            } satisfies MenuAction,
            {
              id: "move-down",
              title: gt("Move down"),
              image: "arrow.down",
              attributes: { disabled: props.canMoveDown !== true },
            } satisfies MenuAction,
          ]
        : [],
    [gt, props.canMoveDown, props.canMoveUp, props.reorderSupported],
  );
  const pinMenuItems = useMemo<MenuAction[]>(
    () =>
      props.pinningSupported
        ? [
            thread.pinnedAt != null
              ? {
                  id: "unpin",
                  title: gt("Unpin", { $context: "verb, thread action" }),
                  image: "pin.slash",
                }
              : { id: "pin", title: gt("Pin", { $context: "verb, thread action" }), image: "pin" },
          ]
        : [],
    [gt, props.pinningSupported, thread.pinnedAt],
  );
  const autoSettleMenuItems = useMemo<MenuAction[]>(
    () =>
      props.autoSettleOptOutSupported
        ? [
            {
              id: "auto-settle",
              title: gt("Auto-settle behavior"),
              image: "timer",
              subactions: [
                {
                  id: "auto-settle:enabled",
                  title: gt("Follow settings"),
                  state: thread.autoSettleDisabledAt == null ? "on" : "off",
                },
                {
                  id: "auto-settle:disabled",
                  title: gt("Never", { $context: "never auto-settle this thread" }),
                  state: thread.autoSettleDisabledAt == null ? "off" : "on",
                },
              ],
            } satisfies MenuAction,
          ]
        : [],
    [gt, props.autoSettleOptOutSupported, thread.autoSettleDisabledAt],
  );
  const canTurnIntoProject = canTurnThreadIntoProject(thread);
  const titleMenuItems = useMemo<MenuAction[]>(
    () => [
      {
        id: "rename",
        title: gt("Rename", { $context: "verb, thread action" }),
        image: "square.and.pencil",
      },
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: props.titleRegenerationSupported,
          isRegenerating: isRegeneratingTitle,
        },
        m,
      ),
      ...(thread.latestRun?.completedAt != null && threadCanArchive(thread.runtime)
        ? [{ id: "mark-unread", title: gt("Mark unread"), image: "envelope.badge" }]
        : []),
      ...(canTurnIntoProject
        ? [
            {
              id: "turn-into-project",
              title: gt("Turn into project"),
              image: "folder.badge.plus",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
    ],
    [
      canTurnIntoProject,
      gt,
      m,
      props.titleRegenerationSupported,
      thread.latestRun,
      thread.runtime,
      isRegeneratingTitle,
    ],
  );
  const menuActions = useMemo<MenuAction[]>(() => {
    const nested = Platform.OS === "ios";
    const localized = (action: MenuAction): MenuAction => ({ ...action, title: m(action.title) });
    const direct: MenuAction[] = [
      ...(thread.branch
        ? [
            {
              id: "new-thread-on-branch",
              title: getThreadListV2NewBranchMenuTitle(thread.branch, m),
              image: "square.and.pencil",
            },
          ]
        : []),
      { id: "copy-thread", title: gt("Copy thread"), image: "text.bubble" },
      { id: "copy-thread-id", title: gt("Copy thread ID"), image: "doc.on.doc" },
      ...(canShareWithGuest
        ? [{ id: "share-guest", title: gt("Share with guest"), image: "person.badge.plus" }]
        : []),
    ];
    if (snoozedRow) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(SNOOZED_MENU_ACTIONS[0]!)],
          reorder: [],
          pin: [],
          secondary: [
            ...titleMenuItems,
            ...autoSettleMenuItems,
            localized(LEGACY_MENU_ACTIONS[0]!),
            localized(SNOOZED_MENU_ACTIONS[1]!),
          ],
        },
        m,
      );
    }
    if (!props.settlementSupported) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(LEGACY_MENU_ACTIONS[0]!)],
          reorder: reorderMenuItems,
          pin: pinMenuItems,
          secondary: [...titleMenuItems, localized(LEGACY_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    if (canUnsettle) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(SLIM_MENU_ACTIONS[0]!)],
          reorder: reorderMenuItems.filter(
            (action) => action.id !== "move-up" && action.id !== "move-down",
          ),
          pin: pinMenuItems,
          secondary: [
            ...titleMenuItems,
            ...autoSettleMenuItems,
            localized(LEGACY_MENU_ACTIONS[0]!),
            localized(SLIM_MENU_ACTIONS[1]!),
          ],
        },
        m,
      );
    }
    return layoutThreadListV2RowMenuActions(
      {
        nested,
        direct: [
          ...direct,
          localized(CARD_MENU_ACTIONS[0]!),
          ...(swipeActions.secondary === "snooze"
            ? [
                {
                  id: "snooze",
                  title: gt("Snooze", { $context: "verb, thread action" }),
                  image: "clock",
                  subactions: snoozePresetActions,
                },
              ]
            : []),
        ],
        reorder: reorderMenuItems,
        pin: pinMenuItems,
        secondary: [
          ...titleMenuItems,
          ...autoSettleMenuItems,
          localized(LEGACY_MENU_ACTIONS[0]!),
          localized(CARD_MENU_ACTIONS[1]!),
        ],
      },
      m,
    );
  }, [
    autoSettleMenuItems,
    canShareWithGuest,
    canUnsettle,
    pinMenuItems,
    props.settlementSupported,
    reorderMenuItems,
    snoozePresetActions,
    snoozedRow,
    gt,
    m,
    swipeActions.secondary,
    thread.branch,
    titleMenuItems,
  ]);
  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "new-thread-on-branch") onNewThreadOnBranch(thread);
      if (nativeEvent.event === "settle") handleSettle();
      if (nativeEvent.event === "unsettle") handleUnsettle();
      if (nativeEvent.event === "unsnooze") handleUnsnooze();
      if (nativeEvent.event === "pin") handlePin();
      if (nativeEvent.event === "unpin") handleUnpin();
      if (nativeEvent.event === "auto-settle:enabled") handleSetAutoSettle(true);
      if (nativeEvent.event === "auto-settle:disabled") handleSetAutoSettle(false);
      if (nativeEvent.event === "arrange") appAtomRegistry.set(threadArrangementOpenAtom, true);
      if (nativeEvent.event === "move-up") handleMoveUp();
      if (nativeEvent.event === "move-down") handleMoveDown();
      if (nativeEvent.event === "archive") handleArchive();
      if (nativeEvent.event === "rename") handleRename();
      if (nativeEvent.event === "regenerate-title") handleRegenerateTitle();
      if (nativeEvent.event === "turn-into-project") void turnThreadIntoProject(thread);
      if (nativeEvent.event === "mark-unread") {
        void markThreadUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
      }
      if (nativeEvent.event === "copy-thread") {
        const target = threadChipCopyTarget(
          { environmentId: thread.environmentId, threadId: thread.id },
          thread.title,
          undefined,
          m,
        );
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, gt("Try copying this thread again."));
        });
      }
      if (nativeEvent.event === "copy-thread-id") {
        copyTextWithHaptic(thread.id, { target: "thread-id" });
      }
      if (nativeEvent.event === "share-guest") {
        navigation.navigate("ThreadGuestShare", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
      }
      if (nativeEvent.event === "delete") handleDelete();
      if (nativeEvent.event === "snooze:custom") {
        setCustomSnoozeOpen(true);
        return;
      }
      const snoozeSelection = resolveThreadListV2SnoozeMenuSelection({
        event: nativeEvent.event,
        displayedPresets: snoozePresets,
        now: new Date(),
        presets: props.snoozePresets,
      });
      if (snoozeSelection._tag === "selected") {
        handleSnooze(snoozeSelection.preset.snoozedUntil);
      } else if (snoozeSelection._tag === "expired") {
        Dialog.alert(
          gt("Could not snooze thread"),
          gt("That snooze time has passed. Choose another time."),
        );
      }
    },
    [
      gt,
      m,
      onNewThreadOnBranch,
      thread,
      navigation,
      handleArchive,
      handleDelete,
      handleRegenerateTitle,
      handleRename,
      handleMoveDown,
      handleMoveUp,
      handlePin,
      handleSettle,
      handleSnooze,
      handleSetAutoSettle,
      handleUnpin,
      handleUnsettle,
      handleUnsnooze,
      markThreadUnread,
      setCustomSnoozeOpen,
      snoozePresets,
      props.snoozePresets,
    ],
  );
  const primaryAction = useMemo(() => {
    if (swipeActions.primary === "archive") {
      return {
        accessibilityLabel: gt("Archive {title}", { title: thread.title }),
        icon: "archivebox" as const,
        label: gt("Archive", { $context: "verb, thread action" }),
        swipeHint: gt("Opens the thread. Swipe left to archive."),
        swipeSnoozeHint: gt("Opens the thread. Swipe left for archive and snooze actions."),
        onPress: handleArchive,
      };
    }
    if (swipeActions.primary === "unsnooze") {
      return {
        accessibilityLabel: gt("Wake {title} now", { title: thread.title }),
        icon: "clock" as const,
        label: gt("Wake", { $context: "verb, thread action" }),
        swipeHint: gt("Opens the thread. Swipe left to wake."),
        swipeSnoozeHint: gt("Opens the thread. Swipe left for wake and snooze actions."),
        onPress: handleUnsnooze,
      };
    }
    return swipeActions.primary === "unsettle"
      ? {
          accessibilityLabel: gt("Un-settle {title}", { title: thread.title }),
          icon: "arrow.uturn.backward" as const,
          label: gt("Un-settle", { $context: "verb, thread action" }),
          swipeHint: gt("Opens the thread. Swipe left to un-settle."),
          swipeSnoozeHint: gt("Opens the thread. Swipe left for un-settle and snooze actions."),
          onPress: handleUnsettle,
        }
      : {
          accessibilityLabel: gt("Settle {title}", { title: thread.title }),
          icon: "checkmark" as const,
          label: gt("Settle", { $context: "verb, thread action" }),
          swipeHint: gt("Opens the thread. Swipe left to settle."),
          swipeSnoozeHint: gt("Opens the thread. Swipe left for settle and snooze actions."),
          onPress: handleSettle,
        };
  }, [
    gt,
    handleArchive,
    handleSettle,
    handleUnsettle,
    handleUnsnooze,
    swipeActions.primary,
    thread.title,
  ]);
  const secondaryAction = useMemo(
    () =>
      swipeActions.secondary === "snooze"
        ? {
            accessibilityLabel: gt("Choose when to snooze {title}", { title: thread.title }),
            icon: "clock" as const,
            label: gt("Snooze", { $context: "verb, thread action" }),
            menu: {
              actions: snoozePresetActions,
              onPressAction: handleMenuAction,
              title: gt("Snooze until"),
            },
            onPress: () => undefined,
          }
        : null,
    [gt, handleMenuAction, snoozePresetActions, swipeActions.secondary, thread.title],
  );
  const canSwipe =
    canOperateThread || (triageOnly && TRIAGE_MENU_ACTION_IDS.has(swipeActions.primary));
  const swipeAccessibilityHint = !canSwipe
    ? gt("Opens the thread")
    : secondaryAction === null
      ? primaryAction.swipeHint
      : primaryAction.swipeSnoozeHint;

  const workingStartedAt = isWorking ? resolveThreadWorkingStartedAt(thread) : null;
  const hasRealProject = !isScratchOrNoProject(props.project);
  const projectLabel =
    hasRealProject && props.project !== null ? props.project.title : gt("No project");
  const isAssistantRow =
    thread.assistantProfile !== undefined || thread.assistantConversationOf !== undefined;
  const assistantTagLabel =
    thread.assistantProfile?.kind === "butler" && !thread.title.includes("管家")
      ? gt("常驻管家")
      : gt("助手");
  const assistantRoleLabel = thread.assistantProfile?.role?.trim() || null;

  const statusPillPalette = selected
    ? {
        bg: "rgba(255, 255, 255, 0.18)",
        border: "rgba(255, 255, 255, 0.24)",
        textColor: undefined,
      }
    : isWorking
      ? {
          bg: isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(16, 185, 129, 0.12)",
          border: isDark ? "rgba(52, 211, 153, 0.3)" : "rgba(16, 185, 129, 0.24)",
          textColor: isDark ? "#6EE7B7" : "#047857",
        }
      : status === "failed"
        ? {
            bg: isDark ? "rgba(239, 68, 68, 0.2)" : "rgba(239, 68, 68, 0.12)",
            border: isDark ? "rgba(248, 113, 113, 0.32)" : "rgba(239, 68, 68, 0.24)",
            textColor: undefined,
          }
        : status === "approval" || status === "limited"
          ? {
              bg: isDark ? "rgba(245, 158, 11, 0.2)" : "rgba(245, 158, 11, 0.13)",
              border: isDark ? "rgba(251, 191, 36, 0.3)" : "rgba(245, 158, 11, 0.24)",
              textColor: undefined,
            }
          : status === "input"
            ? {
                bg: isDark ? "rgba(99, 102, 241, 0.2)" : "rgba(99, 102, 241, 0.12)",
                border: isDark ? "rgba(129, 140, 248, 0.32)" : "rgba(99, 102, 241, 0.24)",
                textColor: undefined,
              }
            : status === "request"
              ? {
                  bg: isDark ? "rgba(217, 70, 239, 0.2)" : "rgba(217, 70, 239, 0.12)",
                  border: isDark ? "rgba(232, 121, 249, 0.32)" : "rgba(217, 70, 239, 0.24)",
                  textColor: undefined,
                }
              : isUnread
                ? {
                    bg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(16, 185, 129, 0.12)",
                    border: isDark ? "rgba(52, 211, 153, 0.3)" : "rgba(16, 185, 129, 0.24)",
                    textColor: undefined,
                  }
                : {
                    bg: isDark ? "rgba(148, 163, 184, 0.18)" : "rgba(100, 116, 139, 0.12)",
                    border: isDark ? "rgba(148, 163, 184, 0.28)" : "rgba(100, 116, 139, 0.2)",
                    textColor: undefined,
                  };

  const tagPillSurface = selected
    ? {
        backgroundColor: "rgba(255, 255, 255, 0.16)",
        borderColor: "rgba(255, 255, 255, 0.2)",
      }
    : isRainyWindow
      ? isDark
        ? {
            backgroundColor: "rgba(170, 184, 232, 0.11)",
            borderColor: "rgba(170, 184, 232, 0.15)",
          }
        : {
            backgroundColor: "rgba(120, 108, 92, 0.08)",
            borderColor: "rgba(120, 108, 92, 0.12)",
          }
      : isDark
        ? {
            backgroundColor: "rgba(255, 255, 255, 0.07)",
            borderColor: "rgba(255, 255, 255, 0.09)",
          }
        : {
            backgroundColor: "rgba(15, 23, 42, 0.05)",
            borderColor: "rgba(15, 23, 42, 0.08)",
          };

  const providerBadgeSurface = selected
    ? {
        backgroundColor: "rgba(255, 255, 255, 0.14)",
        borderColor: "rgba(255, 255, 255, 0.2)",
      }
    : isRainyWindow
      ? isDark
        ? {
            backgroundColor: "rgba(170, 184, 232, 0.09)",
            borderColor: "rgba(170, 184, 232, 0.14)",
          }
        : {
            backgroundColor: "rgba(120, 108, 92, 0.07)",
            borderColor: "rgba(120, 108, 92, 0.12)",
          }
      : isDark
        ? {
            backgroundColor: "rgba(255, 255, 255, 0.06)",
            borderColor: "rgba(255, 255, 255, 0.08)",
          }
        : {
            backgroundColor: "rgba(15, 23, 42, 0.04)",
            borderColor: "rgba(15, 23, 42, 0.07)",
          };

  const providerBadgeContent = providerInstance ? (
    <>
      {providerDrivers.slice(0, -1).map(
        (driver, index) => (
          /* oxlint-disable react/no-array-index-key -- Provider history can repeat a driver; these decorative icons have no local state. */ <View
            key={`${driver}:${index}`}
            className="-mr-1 opacity-35"
          >
            <ProviderIcon provider={driver} size={11} />
          </View>
        ) /* oxlint-enable react/no-array-index-key */,
      )}
      <ProviderInstanceIcon
        iconUrl={providerIconUrl}
        provider={providerInstance.driverKind}
        size={13}
        displayName={providerInstance.displayName}
        accentColor={providerInstance.accentColor}
        showBadge={providerInstance.showBadge}
        surfaceColor={rowAppearance.providerIconSurfaceColor}
      />
      {providerNameLabel ? (
        <Text
          className={cn(
            "ml-1 text-2xs font-t3-medium",
            selected
              ? selectedThreadRowColors.mutedForegroundClassName
              : rowAppearance.mutedForegroundClassName,
          )}
          ellipsizeMode="middle"
          numberOfLines={1}
          style={{ maxWidth: 96 }}
        >
          {providerNameLabel}
        </Text>
      ) : null}
    </>
  ) : null;

  const cardProviderBadge = providerBadgeContent ? (
    <View
      className="shrink-0 flex-row items-center rounded-full border px-1.5 py-[2px]"
      style={providerBadgeSurface}
    >
      {providerBadgeContent}
    </View>
  ) : null;

  const slimProviderBadge = providerBadgeContent ? (
    <View className="shrink-0 flex-row items-center">{providerBadgeContent}</View>
  ) : null;

  const cardContent = (
    <View className="flex-row items-center gap-3">
      <ThreadRowAvatar
        thread={thread}
        project={props.project}
        status={status}
        selected={selected}
        appearance={themeAppearance}
        surfaceColor={rowAppearance.providerIconSurfaceColor}
      />
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-2">
          <Text
            className={cn(
              "flex-1 text-[15px] leading-[21px] font-t3-semibold",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : rowAppearance.foregroundClassName,
              isRegeneratingTitle && "opacity-55",
            )}
            numberOfLines={1}
          >
            {thread.title}
          </Text>
          <View className="shrink-0 flex-row items-center gap-1.5">
            {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
            {pinnedRow ? (
              <SymbolView
                name="pin"
                size={11}
                tintColorClassName={
                  selected
                    ? selectedThreadRowColors.iconTintClassName
                    : rowAppearance.mutedIconTintClassName
                }
                type="monochrome"
              />
            ) : null}
            {showsWoke ? (
              <Pressable
                className="-m-2 p-2"
                accessibilityRole="button"
                accessibilityLabel={gt("Dismiss Woke notification")}
                onPress={handleAcknowledgeWoke}
                onLongPress={() => undefined}
                style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
              >
                <View
                  className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
                  style={{
                    backgroundColor: selected
                      ? "rgba(255, 255, 255, 0.18)"
                      : isDark
                        ? "rgba(245, 158, 11, 0.2)"
                        : "rgba(245, 158, 11, 0.14)",
                    borderColor: selected
                      ? "rgba(255, 255, 255, 0.24)"
                      : isDark
                        ? "rgba(251, 191, 36, 0.32)"
                        : "rgba(245, 158, 11, 0.26)",
                    borderWidth: 1,
                  }}
                >
                  <SymbolView
                    name="bell.badge"
                    size={11}
                    tintColorClassName={
                      selected
                        ? selectedThreadRowColors.iconTintClassName
                        : "accent-warning-foreground"
                    }
                    type="monochrome"
                    weight="semibold"
                  />
                  <Text
                    className={cn(
                      "text-2xs font-t3-semibold",
                      selected
                        ? selectedThreadRowColors.foregroundClassName
                        : "text-warning-foreground",
                    )}
                  >
                    {gt("Woke", { $context: "thread came back from snooze" })}
                  </Text>
                </View>
              </Pressable>
            ) : statusLabel ? (
              <View
                className="flex-row items-center gap-1 rounded-full px-2 py-[3px]"
                style={{
                  backgroundColor: statusPillPalette.bg,
                  borderColor: statusPillPalette.border,
                  borderWidth: 1,
                }}
              >
                {isWorking ? (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 999,
                      backgroundColor: selected ? "#FFFFFF" : isDark ? "#34D399" : "#10B981",
                    }}
                  />
                ) : (
                  <SymbolView
                    name={statusLabel.icon}
                    size={11}
                    tintColorClassName={
                      selected
                        ? selectedThreadRowColors.iconTintClassName
                        : statusLabel.iconTintClassName
                    }
                    type="monochrome"
                    weight="semibold"
                  />
                )}
                <Text
                  className={cn(
                    "text-2xs font-t3-semibold",
                    selected
                      ? selectedThreadRowColors.foregroundClassName
                      : statusPillPalette.textColor === undefined
                        ? statusLabel.className
                        : undefined,
                  )}
                  style={
                    !selected && statusPillPalette.textColor !== undefined
                      ? { color: statusPillPalette.textColor }
                      : undefined
                  }
                >
                  {isWorking
                    ? (statusLabel.label ?? gt("Working", { $context: "thread status" }))
                    : statusLabel.label}
                  {isWorking ? (
                    <ThreadListV2Duration
                      environmentId={thread.environmentId}
                      startedAt={workingStartedAt}
                      leadingSpace
                    />
                  ) : status === "waiting" ? (
                    <ThreadListV2Duration
                      environmentId={thread.environmentId}
                      startedAt={thread.latestRun?.completedAt ?? null}
                      leadingSpace={statusLabel.label !== null}
                    />
                  ) : null}
                </Text>
              </View>
            ) : (
              <Text
                className={cn(
                  "text-2xs tabular-nums",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                {timeLabel}
              </Text>
            )}
          </View>
        </View>
        {props.searchMatch ? (
          <View className="mt-1">
            <ThreadSearchMatchExcerpt
              sidebar={sidebarPane}
              match={props.searchMatch}
              query={props.searchQuery ?? ""}
              selected={selected}
            />
          </View>
        ) : null}
        <View className="mt-1.5 flex-row items-center gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            {(rawStatus === "failed" || rawStatus === "limited") && thread.runtime?.lastError ? (
              <Text
                className={cn(
                  "flex-1 text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : status === "limited"
                      ? "text-warning-foreground"
                      : "text-danger-foreground",
                )}
                numberOfLines={1}
              >
                {thread.runtime.lastError}
              </Text>
            ) : isAssistantRow ? (
              <>
                <View
                  className="shrink-0 rounded-md border px-1.5 py-[2px]"
                  style={{
                    backgroundColor: selected
                      ? "rgba(255, 255, 255, 0.16)"
                      : isDark
                        ? "rgba(167, 139, 250, 0.16)"
                        : "rgba(124, 58, 237, 0.1)",
                    borderColor: selected
                      ? "rgba(255, 255, 255, 0.2)"
                      : isDark
                        ? "rgba(196, 181, 253, 0.22)"
                        : "rgba(124, 58, 237, 0.16)",
                  }}
                >
                  <Text
                    className={cn(
                      "text-2xs font-t3-medium",
                      selected && selectedThreadRowColors.foregroundClassName,
                    )}
                    style={selected ? undefined : { color: isDark ? "#C4B5FD" : "#6D28D9" }}
                  >
                    {assistantTagLabel}
                  </Text>
                </View>
                {assistantRoleLabel ? (
                  <Text
                    className={cn(
                      "min-w-0 flex-1 text-xs",
                      selected
                        ? selectedThreadRowColors.mutedForegroundClassName
                        : rowAppearance.mutedForegroundClassName,
                    )}
                    numberOfLines={1}
                  >
                    {assistantRoleLabel}
                  </Text>
                ) : props.environmentLabel ? (
                  <Text
                    className={cn(
                      "min-w-0 flex-1 text-xs",
                      selected
                        ? selectedThreadRowColors.mutedForegroundClassName
                        : rowAppearance.tertiaryForegroundClassName,
                    )}
                    numberOfLines={1}
                  >
                    {props.environmentLabel}
                  </Text>
                ) : null}
              </>
            ) : (
              <>
                <View
                  className="max-w-[70%] shrink flex-row items-center gap-1 rounded-md border px-1.5 py-[2px]"
                  style={tagPillSurface}
                >
                  <Text
                    className={cn(
                      "shrink text-2xs font-t3-medium",
                      selected
                        ? selectedThreadRowColors.foregroundClassName
                        : rowAppearance.mutedForegroundClassName,
                    )}
                    numberOfLines={1}
                  >
                    {projectLabel}
                  </Text>
                </View>
                {props.environmentLabel ? (
                  <View className="min-w-0 flex-1 flex-row items-center gap-1">
                    {props.environmentMachine ? (
                      <EnvironmentMachineSymbol
                        kind={props.environmentMachine}
                        size={Math.min(machineIconSize, 12)}
                        tintColorClassName={
                          selected
                            ? selectedThreadRowColors.mutedIconTintClassName
                            : rowAppearance.tertiaryIconTintClassName
                        }
                      />
                    ) : null}
                    <Text
                      className={cn(
                        "shrink text-2xs",
                        selected
                          ? selectedThreadRowColors.mutedForegroundClassName
                          : rowAppearance.tertiaryForegroundClassName,
                      )}
                      numberOfLines={1}
                    >
                      {props.environmentLabel}
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </View>
          <View className="shrink-0 flex-row items-center gap-1.5">
            {pr ? (
              <Pressable
                // Padding cancelled by negative margin grows the touch target into
                // the row padding without moving the badge.
                className="-m-2 flex-row items-center gap-1 p-2"
                accessibilityRole="button"
                accessibilityLabel={prBadgeLabel ?? undefined}
                onPress={handleOpenPullRequests}
                // Handle long-press so opening the iOS row menu cannot also open the PR on release.
                onLongPress={() => undefined}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <SymbolView
                  name={
                    pr.kind === "stack"
                      ? PullRequestGlyph.stack
                      : pr.state === null
                        ? PullRequestGlyph.pullRequest
                        : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
                  }
                  size={11}
                  tintColorClassName={
                    pr.state === null || pr.isDraft
                      ? rowAppearance.mutedIconTintClassName
                      : pr.state === "open"
                        ? "accent-adaptive-emerald-600-400"
                        : pr.state === "closed"
                          ? "accent-adaptive-rose-600-400"
                          : "accent-adaptive-violet-600-400"
                  }
                />
                <Text
                  accessibilityLabel={pr.accessibilityLabel}
                  className={cn("text-2xs", pr.textClassName)}
                  style={{ fontFamily: MONO_FONT }}
                >
                  {pr.label}
                </Text>
              </Pressable>
            ) : null}
            {cardProviderBadge}
          </View>
        </View>
      </View>
    </View>
  );

  const rowContent = (close: () => void) =>
    variant === "card" ? (
      <RowPressable
        key={`${thread.environmentId}:${thread.id}`}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        className={rowAppearance.className}
        accessibilityHint={swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityActions={rowAccessibilityActions}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
          if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
        }}
        onPress={() => {
          close();
          selectThread();
        }}
        style={rowAppearance.cardStyle}
      >
        {sidebarPane ? (
          cardContent
        ) : (
          <View>
            <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{cardContent}</View>
            {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
              <View className="ml-5 h-px bg-border-subtle" />
            ) : null}
          </View>
        )}
      </RowPressable>
    ) : (
      <RowPressable
        key={`${thread.environmentId}:${thread.id}`}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        accessibilityHint={swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        className={rowAppearance.className}
        onPress={() => {
          close();
          selectThread();
        }}
        style={rowAppearance.style}
      >
        <View
          className={cn(
            "min-h-[48px] flex-row items-center gap-2.5 px-3 py-2",
            sidebarPane && "px-3",
          )}
        >
          <ThreadRowAvatar
            thread={thread}
            project={props.project}
            status={status}
            slim
            selected={selected}
            appearance={themeAppearance}
            surfaceColor={rowAppearance.providerIconSurfaceColor}
          />
          <View className="min-w-0 flex-1">
            <View className="flex-row items-center gap-2">
              <Text
                className={cn(
                  "flex-1 text-sm font-t3-medium",
                  selected
                    ? selectedThreadRowColors.foregroundClassName
                    : rowAppearance.mutedForegroundClassName,
                  isRegeneratingTitle && "opacity-55",
                )}
                numberOfLines={1}
              >
                {thread.title}
              </Text>
              {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
              <Text
                className={cn(
                  "shrink-0 text-2xs tabular-nums",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : snoozedRow
                      ? rowAppearance.mutedForegroundClassName
                      : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                {!pendingSync && snoozedRow && snoozeWakeLabelText !== undefined
                  ? snoozeWakeLabelText
                  : timeLabel}
              </Text>
            </View>
            <View className="mt-0.5 flex-row items-center justify-between gap-2">
              <Text
                className={cn(
                  "min-w-0 flex-1 text-2xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
                numberOfLines={1}
              >
                {isAssistantRow ? assistantTagLabel : projectLabel}
              </Text>
              {slimProviderBadge}
            </View>
            {props.searchMatch ? (
              <ThreadSearchMatchExcerpt
                sidebar={sidebarPane}
                match={props.searchMatch}
                query={props.searchQuery ?? ""}
                selected={selected}
              />
            ) : null}
          </View>
        </View>
      </RowPressable>
    );

  const activeDivider = props.showActiveDivider ? (
    <ThreadListV2SectionDivider label={gt("Threads")} pane={props.pane} />
  ) : null;

  if (!canSwipe)
    return (
      <>
        {activeDivider}
        <View style={rowAppearance.swipeContainerStyle}>{rowContent(() => {})}</View>
      </>
    );

  return (
    <View collapsable={false}>
      {activeDivider}
      {customSnoozeOpen && (
        <CustomSnoozeSheet onClose={() => setCustomSnoozeOpen(false)} onSnooze={handleSnooze} />
      )}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={`${thread.environmentId}:${thread.id}`}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        compactActions={variant === "slim"}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
        resetKey={`${thread.environmentId}:${thread.id}:${variant}:${snoozedRow}:${thread.settledAt}:${thread.unsettledAt}:${thread.snoozedUntil}:${thread.pinnedAt}`}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={thread.title}
      >
        {(close) => (
          <Menu
            accessibilityLabel={rowAccessibilityLabel}
            actions={
              triageOnly
                ? menuActions.filter((action) => TRIAGE_MENU_ACTION_IDS.has(action.id ?? ""))
                : menuActions
            }
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            {rowContent(close)}
          </Menu>
        )}
      </ThreadSwipeable>
    </View>
  );
});
