import { assistantAvatarPreset } from "../../custom/assistantProfiles";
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
import { useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useMemo, useState, type ComponentProps } from "react";
import { Platform, Pressable, Text as RNText, useWindowDimensions, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { providerInstanceNameLabel } from "../../components/ProviderIcon";
import { AssistantAvatarSvg, resolveAssistantVisual } from "../../custom";
import { useNowAfter } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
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
    lightBg: "rgba(99, 102, 241, 0.13)",
    darkBg: "rgba(129, 140, 248, 0.19)",
    lightIcon: "#4F46E5",
    darkIcon: "#A5B4FC",
  },
  {
    lightBg: "rgba(14, 165, 233, 0.13)",
    darkBg: "rgba(56, 189, 248, 0.19)",
    lightIcon: "#0284C7",
    darkIcon: "#7DD3FC",
  },
  {
    lightBg: "rgba(20, 184, 166, 0.13)",
    darkBg: "rgba(45, 212, 191, 0.19)",
    lightIcon: "#0D9488",
    darkIcon: "#5EEAD4",
  },
  {
    lightBg: "rgba(245, 158, 11, 0.14)",
    darkBg: "rgba(251, 191, 36, 0.19)",
    lightIcon: "#B45309",
    darkIcon: "#FCD34D",
  },
  {
    lightBg: "rgba(236, 72, 153, 0.12)",
    darkBg: "rgba(244, 114, 182, 0.19)",
    lightIcon: "#BE185D",
    darkIcon: "#F9A8D4",
  },
  {
    lightBg: "rgba(139, 92, 246, 0.13)",
    darkBg: "rgba(167, 139, 250, 0.19)",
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

const WorkingStatusLamp = memo(function WorkingStatusLamp(props: {
  readonly appearance: MobileThemeAppearance;
}) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        right: -3,
        bottom: -3,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <GlimmerLampDot appearance={props.appearance} size="sm" />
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
}) {
  const isDark = props.appearance === "dark";
  const slim = props.slim === true;
  const size = slim ? 28 : 34;
  const borderRadius = slim ? 9 : 11;
  const isWorking = props.status === "working";
  const assistantProfile = props.thread.assistantProfile;
  const isAssistantConversation = props.thread.assistantConversationOf !== undefined;
  const isDelegated = props.thread.delegatedFrom != null;
  const hasRealProject = !isScratchOrNoProject(props.project);

  let backgroundColor: string;
  let content: React.ReactNode;

  if (assistantProfile !== undefined) {
    const preset = assistantAvatarPreset(assistantProfile);
    const visual = resolveAssistantVisual(preset, props.thread.id);
    const primaryHex = (isDark ? visual.palette.dark : visual.palette.light)[0];
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.18)"
      : hexWithAlpha(primaryHex, isDark ? 0.22 : 0.15);
    content = (
      <AssistantAvatarSvg
        preset={preset}
        seed={props.thread.id}
        size={slim ? 19 : 24}
        mood={props.status === "failed" ? "error" : "idle"}
        appearance={props.appearance}
      />
    );
  } else if (isAssistantConversation) {
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.18)"
      : isDark
        ? "rgba(167, 139, 250, 0.2)"
        : "rgba(124, 58, 237, 0.13)";
    content = (
      <SymbolView
        name="robot"
        size={slim ? 14 : 17}
        tintColor={props.selected ? "#FFFFFF" : isDark ? "#C4B5FD" : "#7C3AED"}
        type="monochrome"
      />
    );
  } else if (hasRealProject && props.project !== null) {
    const tint = pickAvatarTint(props.project.title);
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.18)"
      : isDark
        ? tint.darkBg
        : tint.lightBg;
    content = (
      <View style={slim ? { opacity: 0.78 } : undefined}>
        <ProjectFavicon
          environmentId={props.thread.environmentId}
          faviconPath={props.project.faviconPath}
          projectIcon={props.project.projectIcon}
          size={slim ? 15 : 19}
          projectTitle={props.project.title}
          workspaceRoot={props.project.workspaceRoot}
        />
      </View>
    );
  } else if (isDelegated) {
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.18)"
      : isDark
        ? "rgba(251, 191, 36, 0.2)"
        : "rgba(217, 119, 6, 0.13)";
    content = (
      <SymbolView
        name="bolt.circle"
        size={slim ? 14 : 17}
        tintColor={props.selected ? "#FFFFFF" : isDark ? "#FCD34D" : "#D97706"}
        type="monochrome"
      />
    );
  } else {
    const tint = pickAvatarTint(props.thread.id);
    backgroundColor = props.selected
      ? "rgba(255, 255, 255, 0.18)"
      : isWorking
        ? isDark
          ? "rgba(52, 211, 153, 0.18)"
          : "rgba(16, 185, 129, 0.14)"
        : isDark
          ? tint.darkBg
          : tint.lightBg;
    content = (
      <SymbolView
        name="text.bubble"
        size={slim ? 14 : 16}
        tintColor={
          props.selected
            ? "#FFFFFF"
            : isWorking
              ? isDark
                ? "#6EE7B7"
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
        borderWidth: 0,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        flexShrink: 0,
      }}
    >
      {content}
      {isWorking && !slim ? <WorkingStatusLamp appearance={props.appearance} /> : null}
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
  readonly count?: number;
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
  const sidebarPane = props.pane === "sidebar";
  const isRainyWindow = !sidebarPane && themeId === "rainy-window";
  const glimmerTokens = getGlimmerDepthTokens(themeAppearance);

  if (isRainyWindow) {
    const glimmerContent = (
      <>
        <RNText
          style={{
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "600",
            letterSpacing: 0.2,
            color: glimmerTokens.t2,
            includeFontPadding: false,
          }}
        >
          {props.label}
        </RNText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {props.count !== undefined ? (
            <RNText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: glimmerTokens.t3,
                },
              ]}
            >
              {props.count}
            </RNText>
          ) : null}
          {props.disclosure ? (
            <SymbolView
              name="chevron.down"
              size={11}
              tintColor={glimmerTokens.t3}
              type="monochrome"
              weight="semibold"
              style={{
                transform: [{ rotate: props.disclosure.expanded ? "0deg" : "-90deg" }],
              }}
            />
          ) : null}
        </View>
      </>
    );

    const rowStyle = {
      height: 34,
      marginTop: 24,
      paddingHorizontal: 20,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
    };

    return props.disclosure ? (
      <Pressable
        accessibilityHint={props.disclosure.accessibilityHint}
        accessibilityLabel={props.disclosure.accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{
          disabled: props.disclosure.disabled,
          expanded: props.disclosure.expanded,
        }}
        disabled={props.disclosure.disabled}
        onPress={() => {
          void Haptics.selectionAsync();
          props.disclosure?.onToggle();
        }}
        style={({ pressed }) => ({ ...rowStyle, opacity: pressed ? 0.6 : 1 })}
      >
        {glimmerContent}
      </Pressable>
    ) : (
      <View style={rowStyle}>{glimmerContent}</View>
    );
  }

  const working = props.tone === "working";
  const snoozed = props.tone === "snoozed";
  const className = cn(
    "mb-2 flex-row items-center justify-between gap-2",
    working ? "mt-2" : "mt-5",
    sidebarPane ? "px-3" : "px-4",
  );
  const titleText =
    props.badgeCount !== undefined ? `${props.label} · ${props.badgeCount}` : props.label;
  const titleColorStyle = working ? { color: glimmerTokens.statusLiveColor } : undefined;
  const content = (
    <>
      <View className="flex-row items-center gap-1.5">
        {working ? (
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              backgroundColor: glimmerTokens.statusLiveColor,
            }}
          />
        ) : null}
        <Text
          className={cn(
            "text-xs tabular-nums",
            working ? "font-t3-semibold" : "font-t3-medium",
            titleColorStyle === undefined
              ? sidebarPane
                ? "text-drawer-foreground-muted"
                : snoozed
                  ? "text-foreground-secondary"
                  : "text-foreground-muted"
              : undefined,
          )}
          style={titleColorStyle}
        >
          {titleText}
        </Text>
      </View>
      {props.disclosure ? (
        <SymbolView
          name="chevron.down"
          size={11}
          tintColor={titleColorStyle?.color}
          tintColorClassName={
            titleColorStyle === undefined
              ? sidebarPane
                ? "accent-drawer-foreground-muted"
                : snoozed
                  ? "accent-icon-muted"
                  : "accent-foreground-muted"
              : undefined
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
      count={props.count}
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
  const glimmerTokens = getGlimmerDepthTokens(themeAppearance);
  const label =
    props.state === "loading"
      ? gt("Loading", { $context: "older threads are loading" })
      : props.state === "failed"
        ? gt("Could not load older threads. Retry")
        : gt(
            "{count, plural, one {Show more ({count} settled hidden)} other {Show more ({count} settled hidden)}}",
            { count: props.hiddenCount },
          );
  if (isRainyWindow) {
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
        style={({ pressed }) => ({
          paddingVertical: 12,
          paddingHorizontal: 20,
          alignItems: "center",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <RNText
          style={{
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "500",
            color: glimmerTokens.t3,
            includeFontPadding: false,
          }}
        >
          {label}
        </RNText>
      </Pressable>
    );
  }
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
        "mt-2 items-center rounded-[15px] py-2.5",
        props.pane === "sidebar" ? "mx-3 border border-drawer-border" : "mx-4 bg-card",
      )}
      style={({ pressed }) => ({
        opacity: pressed ? 0.65 : 1,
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

  const glimmerTokens = getGlimmerDepthTokens(themeAppearance);
  const isRainyWindow = !sidebarPane && themeId === "rainy-window";
  const hasRealProject = !isScratchOrNoProject(props.project);
  const projectLabel =
    hasRealProject && props.project !== null ? props.project.title : gt("No project");
  const pendingMetaText = [projectLabel, branch, props.environmentLabel]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
  const rowContent = isRainyWindow ? (
    <View style={{ paddingVertical: 13, paddingHorizontal: 20, position: "relative" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <RNText
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 17,
            lineHeight: 22,
            fontWeight: "500",
            color: selected ? theme["--color-thread-selected-foreground"] : glimmerTokens.t1,
            includeFontPadding: false,
          }}
        >
          {pendingTask.title}
        </RNText>
        <RNText
          numberOfLines={1}
          style={{
            flexShrink: 0,
            fontSize: 13,
            lineHeight: 22,
            fontWeight: "500",
            color: selected
              ? theme["--color-thread-selected-foreground-muted"]
              : glimmerTokens.lampText,
            includeFontPadding: false,
          }}
        >
          {isDraft ? gt("Draft") : gt("Sends on reconnect")}
        </RNText>
      </View>
      <RNText
        numberOfLines={1}
        style={{
          marginTop: 2,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "400",
          color: selected ? theme["--color-thread-selected-foreground-muted"] : glimmerTokens.t2,
          includeFontPadding: false,
        }}
      >
        {pendingMetaText}
      </RNText>
      {props.showTrailingDivider === true ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 20,
            right: 0,
            bottom: 0,
            height: 1,
            backgroundColor: glimmerTokens.line,
          }}
        />
      ) : null}
    </View>
  ) : (
    <View className="flex-row items-center gap-3">
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 11,
          backgroundColor: selected
            ? "rgba(255, 255, 255, 0.18)"
            : isDark
              ? "rgba(251, 191, 36, 0.18)"
              : "rgba(245, 158, 11, 0.13)",
          borderWidth: 0,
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
            size={19}
            projectTitle={props.project.title}
            workspaceRoot={props.project.workspaceRoot}
          />
        ) : (
          <SymbolView
            name={isDraft ? "square.and.pencil" : "clock"}
            size={16}
            tintColor={selected ? "#FFFFFF" : glimmerTokens.statusWarnColor}
            type="monochrome"
          />
        )}
      </View>
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-2">
          <Text
            className={cn(
              "flex-1 text-[15px] leading-[21px] font-t3-semibold",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : rowAppearance.foregroundClassName,
            )}
            numberOfLines={1}
          >
            {pendingTask.title}
          </Text>
          <View className="shrink-0 flex-row items-center gap-1">
            <SymbolView
              name={isDraft ? "square.and.pencil" : "clock"}
              size={11}
              tintColor={selected ? undefined : glimmerTokens.statusWarnColor}
              tintColorClassName={selected ? selectedThreadRowColors.iconTintClassName : undefined}
              type="monochrome"
              weight="semibold"
            />
            <Text
              className={cn(
                "text-2xs font-t3-semibold",
                selected && selectedThreadRowColors.foregroundClassName,
              )}
              style={selected ? undefined : { color: glimmerTokens.statusWarnColor }}
            >
              {isDraft ? <T>Draft</T> : <T>Sends on reconnect</T>}
            </Text>
          </View>
        </View>
        <View className="mt-1 flex-row items-center gap-1.5">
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
        fullSwipeWidth={props.fullSwipeWidth ?? (isRainyWindow ? windowWidth : windowWidth - 32)}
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
              {sidebarPane || isRainyWindow ? (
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
  const { width: windowWidth } = useWindowDimensions();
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
  const providerIconUrl = useMemo(() => {
    const provider = props.providers?.find(
      (candidate) =>
        candidate.instanceId ===
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
    );
    return provider?.iconUrl;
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
  const glimmerTokens = getGlimmerDepthTokens(themeAppearance);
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
      ? gt("Butler")
      : gt("Assistant");
  const assistantRoleLabel = thread.assistantProfile?.role?.trim() || null;

  const isAttentionStatus =
    status === "failed" ||
    status === "limited" ||
    status === "approval" ||
    status === "input" ||
    status === "request";
  const attentionToneColor =
    status === "failed"
      ? glimmerTokens.statusErrorColor
      : status === "approval" || status === "limited"
        ? glimmerTokens.statusWarnColor
        : glimmerTokens.statusAccentColor;

  const workingStatusText = statusLabel?.label ?? gt("Working", { $context: "thread status" });
  const cardSubtitle = isAssistantRow
    ? [
        assistantTagLabel,
        assistantRoleLabel ?? (isWorking ? workingStatusText : null),
        props.environmentLabel,
      ]
        .filter((part): part is string => Boolean(part))
        .join(" · ")
    : [
        projectLabel,
        isWorking
          ? workingStatusText
          : isUnread
            ? gt("Done", { $context: "thread status, turn finished" })
            : null,
        props.environmentLabel,
      ]
        .filter((part): part is string => Boolean(part))
        .join(" · ");

  const slimSubtitle = [
    isAssistantRow ? assistantTagLabel : projectLabel,
    snoozedRow ? null : gt("Settled", { $context: "thread list section" }),
    props.environmentLabel,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  const glimmerCardSubtitle = isAssistantRow
    ? [assistantTagLabel, assistantRoleLabel, props.environmentLabel]
        .filter((part): part is string => Boolean(part))
        .join(" · ")
    : [projectLabel, props.environmentLabel]
        .filter((part): part is string => Boolean(part))
        .join(" · ");

  const glimmerCardContent = (
    <View style={{ paddingVertical: 13, paddingHorizontal: 20, position: "relative" }}>
      {isUnread && !selected ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 7,
            top: 21,
            width: 7,
            height: 7,
            borderRadius: 3.5,
            backgroundColor: glimmerTokens.t1,
          }}
        />
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <RNText
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 17,
            lineHeight: 22,
            fontWeight: isUnread ? "600" : "500",
            color: selected ? theme["--color-thread-selected-foreground"] : glimmerTokens.t1,
            opacity: isRegeneratingTitle ? 0.55 : 1,
            includeFontPadding: false,
          }}
        >
          {thread.title}
        </RNText>
        <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
          {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
          {pinnedRow ? (
            <SymbolView
              name="pin"
              size={11}
              tintColor={selected ? undefined : glimmerTokens.t3}
              tintColorClassName={selected ? selectedThreadRowColors.iconTintClassName : undefined}
              type="monochrome"
            />
          ) : null}
          {showsWoke ? (
            <Pressable
              className="-m-2 flex-row items-center gap-1 p-2"
              accessibilityRole="button"
              accessibilityLabel={gt("Dismiss Woke notification")}
              onPress={handleAcknowledgeWoke}
              onLongPress={() => undefined}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <RNText
                style={{
                  fontSize: 13,
                  lineHeight: 22,
                  fontWeight: "600",
                  color: selected
                    ? theme["--color-thread-selected-foreground"]
                    : glimmerTokens.lampText,
                  includeFontPadding: false,
                }}
              >
                {gt("Woke", { $context: "thread came back from snooze" })}
              </RNText>
            </Pressable>
          ) : isWorking ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <GlimmerLampDot appearance={themeAppearance} size="sm" />
              <RNText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 13,
                    lineHeight: 22,
                    fontWeight: "500",
                    color: selected
                      ? theme["--color-thread-selected-foreground"]
                      : glimmerTokens.lampText,
                  },
                ]}
              >
                {workingStartedAt !== null ? (
                  <ThreadListV2Duration
                    environmentId={thread.environmentId}
                    startedAt={workingStartedAt}
                    leadingSpace={false}
                  />
                ) : (
                  workingStatusText
                )}
              </RNText>
            </View>
          ) : status === "waiting" ? (
            <RNText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 13,
                  lineHeight: 22,
                  fontWeight: "400",
                  color: selected
                    ? theme["--color-thread-selected-foreground-muted"]
                    : glimmerTokens.t3,
                },
              ]}
            >
              <ThreadListV2Duration
                environmentId={thread.environmentId}
                startedAt={thread.latestRun?.completedAt ?? null}
                leadingSpace={false}
              />
            </RNText>
          ) : isAttentionStatus && statusLabel ? (
            <RNText
              style={{
                fontSize: 13,
                lineHeight: 22,
                fontWeight: "600",
                color: selected
                  ? theme["--color-thread-selected-foreground"]
                  : status === "failed"
                    ? glimmerTokens.bad
                    : glimmerTokens.t1,
                includeFontPadding: false,
              }}
            >
              {statusLabel.label}
            </RNText>
          ) : (
            <RNText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  fontSize: 13,
                  lineHeight: 22,
                  fontWeight: "400",
                  color: selected
                    ? theme["--color-thread-selected-foreground-muted"]
                    : glimmerTokens.t3,
                },
              ]}
            >
              {timeLabel}
            </RNText>
          )}
        </View>
      </View>
      {props.searchMatch ? (
        <View style={{ marginTop: 4 }}>
          <ThreadSearchMatchExcerpt
            sidebar={sidebarPane}
            match={props.searchMatch}
            query={props.searchQuery ?? ""}
            selected={selected}
          />
        </View>
      ) : null}
      <View style={{ marginTop: 2, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {(rawStatus === "failed" || rawStatus === "limited") && thread.runtime?.lastError ? (
            <RNText
              numberOfLines={1}
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "400",
                color: selected
                  ? theme["--color-thread-selected-foreground-muted"]
                  : status === "limited"
                    ? glimmerTokens.t2
                    : glimmerTokens.bad,
                includeFontPadding: false,
              }}
            >
              {thread.runtime.lastError}
            </RNText>
          ) : (
            <RNText
              numberOfLines={1}
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "400",
                color: selected
                  ? theme["--color-thread-selected-foreground-muted"]
                  : glimmerTokens.t2,
                includeFontPadding: false,
              }}
            >
              {glimmerCardSubtitle}
            </RNText>
          )}
        </View>
        {pr ? (
          <Pressable
            className="-m-2 shrink-0 flex-row items-center gap-1 p-2"
            accessibilityRole="button"
            accessibilityLabel={prBadgeLabel ?? undefined}
            onPress={handleOpenPullRequests}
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
              tintColor={glimmerTokens.t3}
              type="monochrome"
            />
            <RNText
              accessibilityLabel={pr.accessibilityLabel}
              style={{
                fontFamily: MONO_FONT,
                fontSize: 12,
                lineHeight: 18,
                color: glimmerTokens.t3,
                includeFontPadding: false,
              }}
            >
              {pr.label}
            </RNText>
          </Pressable>
        ) : null}
      </View>
      {props.showTrailingDivider === true ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 20,
            right: 0,
            bottom: 0,
            height: 1,
            backgroundColor: glimmerTokens.line,
          }}
        />
      ) : null}
    </View>
  );

  const cardContent = (
    <View className="flex-row items-center gap-3">
      <ThreadRowAvatar
        thread={thread}
        project={props.project}
        status={status}
        selected={selected}
        appearance={themeAppearance}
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
                className="-m-2 flex-row items-center gap-1 p-2"
                accessibilityRole="button"
                accessibilityLabel={gt("Dismiss Woke notification")}
                onPress={handleAcknowledgeWoke}
                onLongPress={() => undefined}
                style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
              >
                <SymbolView
                  name="bell.badge"
                  size={11}
                  tintColor={selected ? undefined : glimmerTokens.statusWarnColor}
                  tintColorClassName={
                    selected ? selectedThreadRowColors.iconTintClassName : undefined
                  }
                  type="monochrome"
                  weight="semibold"
                />
                <Text
                  className={cn(
                    "text-2xs font-t3-semibold",
                    selected && selectedThreadRowColors.foregroundClassName,
                  )}
                  style={selected ? undefined : { color: glimmerTokens.statusWarnColor }}
                >
                  {gt("Woke", { $context: "thread came back from snooze" })}
                </Text>
              </Pressable>
            ) : isWorking ? (
              <Text
                className={cn(
                  "text-xs tabular-nums",
                  selected && selectedThreadRowColors.foregroundClassName,
                )}
                style={selected ? undefined : { color: glimmerTokens.statusLiveColor }}
              >
                {workingStartedAt !== null ? (
                  <>
                    {statusLabel?.label ? `${statusLabel.label} · ` : null}
                    <ThreadListV2Duration
                      environmentId={thread.environmentId}
                      startedAt={workingStartedAt}
                      leadingSpace={false}
                    />
                  </>
                ) : (
                  workingStatusText
                )}
              </Text>
            ) : status === "waiting" ? (
              <Text
                className={cn(
                  "text-2xs tabular-nums",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
              >
                <ThreadListV2Duration
                  environmentId={thread.environmentId}
                  startedAt={thread.latestRun?.completedAt ?? null}
                  leadingSpace={false}
                />
              </Text>
            ) : isAttentionStatus && statusLabel ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name={statusLabel.icon}
                  size={11}
                  tintColor={selected ? undefined : attentionToneColor}
                  tintColorClassName={
                    selected ? selectedThreadRowColors.iconTintClassName : undefined
                  }
                  type="monochrome"
                  weight="semibold"
                />
                <Text
                  className={cn(
                    "text-2xs font-t3-semibold",
                    selected && selectedThreadRowColors.foregroundClassName,
                  )}
                  style={selected ? undefined : { color: attentionToneColor }}
                >
                  {statusLabel.label}
                </Text>
              </View>
            ) : (
              <View className="flex-row items-center gap-1.5">
                {isUnread ? (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 999,
                      backgroundColor: selected ? "#FFFFFF" : glimmerTokens.statusLiveColor,
                    }}
                  />
                ) : null}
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
              </View>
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
        <View className="mt-1 flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            {(rawStatus === "failed" || rawStatus === "limited") && thread.runtime?.lastError ? (
              <Text
                className={cn(
                  "text-xs",
                  selected && selectedThreadRowColors.mutedForegroundClassName,
                )}
                style={
                  selected
                    ? undefined
                    : {
                        color:
                          status === "limited"
                            ? glimmerTokens.statusWarnColor
                            : glimmerTokens.statusErrorColor,
                      }
                }
                numberOfLines={1}
              >
                {thread.runtime.lastError}
              </Text>
            ) : (
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
                numberOfLines={1}
              >
                {cardSubtitle}
              </Text>
            )}
          </View>
          {pr ? (
            <Pressable
              // Padding cancelled by negative margin grows the touch target into
              // the row padding without moving the badge.
              className="-m-2 shrink-0 flex-row items-center gap-1 p-2"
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
        {isRainyWindow ? (
          glimmerCardContent
        ) : sidebarPane ? (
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
    ) : isRainyWindow ? (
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
        <View style={{ paddingVertical: 10, paddingHorizontal: 20 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <RNText
              numberOfLines={1}
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "400",
                color: selected ? theme["--color-thread-selected-foreground"] : glimmerTokens.t2,
                opacity: isRegeneratingTitle ? 0.55 : 1,
                includeFontPadding: false,
              }}
            >
              {thread.title}
            </RNText>
            {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
            <RNText
              numberOfLines={1}
              style={{
                flexShrink: 0,
                maxWidth: 92,
                fontSize: 13,
                lineHeight: 20,
                fontWeight: "400",
                color: selected
                  ? theme["--color-thread-selected-foreground-muted"]
                  : glimmerTokens.t3,
                includeFontPadding: false,
              }}
            >
              {isAssistantRow ? assistantTagLabel : projectLabel}
            </RNText>
            <RNText
              numberOfLines={1}
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                {
                  flexShrink: 0,
                  minWidth: 50,
                  textAlign: "right",
                  fontSize: 13,
                  lineHeight: 20,
                  fontWeight: "400",
                  color: selected
                    ? theme["--color-thread-selected-foreground-muted"]
                    : glimmerTokens.t3,
                },
              ]}
            >
              {!pendingSync && snoozedRow && snoozeWakeLabelText !== undefined
                ? snoozeWakeLabelText
                : timeLabel}
            </RNText>
          </View>
          {props.searchMatch ? (
            <View style={{ marginTop: 4 }}>
              <ThreadSearchMatchExcerpt
                sidebar={sidebarPane}
                match={props.searchMatch}
                query={props.searchQuery ?? ""}
                selected={selected}
              />
            </View>
          ) : null}
        </View>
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
            "min-h-[48px] flex-row items-center gap-2.5 px-3.5 py-2.5",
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
            <Text
              className={cn(
                "mt-0.5 text-2xs",
                selected
                  ? selectedThreadRowColors.mutedForegroundClassName
                  : rowAppearance.tertiaryForegroundClassName,
              )}
              numberOfLines={1}
            >
              {slimSubtitle}
            </Text>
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
        fullSwipeWidth={props.fullSwipeWidth ?? (isRainyWindow ? windowWidth : windowWidth - 32)}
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
