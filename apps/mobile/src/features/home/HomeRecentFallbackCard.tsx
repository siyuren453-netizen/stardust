import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { Platform, Pressable, View, type ViewStyle } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import { useArchivedThreadSnapshots } from "../archive/useArchivedThreadSnapshots";
import { selectHomeFallbackArchivedThreads } from "./glimmerHomeHero";

const MONOGRAM_TINTS = [
  {
    lightBg: "rgba(99, 102, 241, 0.13)",
    darkBg: "rgba(129, 140, 248, 0.19)",
    lightFg: "#4F46E5",
    darkFg: "#A5B4FC",
  },
  {
    lightBg: "rgba(20, 184, 166, 0.14)",
    darkBg: "rgba(45, 212, 191, 0.19)",
    lightFg: "#0D9488",
    darkFg: "#5EEAD4",
  },
  {
    lightBg: "rgba(245, 158, 11, 0.14)",
    darkBg: "rgba(251, 191, 36, 0.19)",
    lightFg: "#D97706",
    darkFg: "#FCD34D",
  },
  {
    lightBg: "rgba(59, 130, 246, 0.13)",
    darkBg: "rgba(96, 165, 250, 0.19)",
    lightFg: "#2563EB",
    darkFg: "#93C5FD",
  },
] as const;

function pickMonogramTint(seed: string) {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return MONOGRAM_TINTS[hash % MONOGRAM_TINTS.length]!;
}

function groupedCardStyle(
  appearance: MobileThemeAppearance,
  lineColor?: string | undefined,
): ViewStyle {
  const isDark = appearance === "dark";
  return {
    borderWidth: 0.5,
    borderColor: lineColor ?? (isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 19, 24, 0.06)"),
    ...(Platform.OS === "ios"
      ? {
          shadowColor: isDark ? "#000000" : "#0F172A",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: isDark ? 0.24 : 0.045,
          shadowRadius: 10,
        }
      : { elevation: 1 }),
  };
}

export interface HomeRecentFallbackCardProps {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly nowMs: number;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly excludedThreadKeys: ReadonlySet<string>;
  readonly environmentLabelById: ReadonlyMap<string, string>;
  readonly hasMultipleEnvironments: boolean;
  readonly assistantThreadCount: number;
  readonly onOpenArchivedThread: (ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => void;
  readonly onOpenArchive?: (() => void) | undefined;
  readonly onOpenAssistants?: (() => void) | undefined;
  readonly onStartNewTask?: (() => void) | undefined;
}

export function HomeRecentFallbackCard(props: HomeRecentFallbackCardProps) {
  const gt = useGT();
  const m = useMessages();
  const isDark = props.appearance === "dark";
  const archivedSnapshots = useArchivedThreadSnapshots(props.environmentIds, true);
  const archivedThreads = useMemo(
    () =>
      selectHomeFallbackArchivedThreads({
        snapshots: archivedSnapshots.snapshots,
        projects: props.projects,
        environmentId: props.selectedEnvironmentId,
        projectRefs: props.projectRefs,
        excludedThreadKeys: props.excludedThreadKeys,
        environmentLabelById: props.environmentLabelById,
        hasMultipleEnvironments: props.hasMultipleEnvironments,
        resolve: m,
      }),
    [
      archivedSnapshots.snapshots,
      props.environmentLabelById,
      props.excludedThreadKeys,
      props.hasMultipleEnvironments,
      props.projectRefs,
      props.projects,
      props.selectedEnvironmentId,
      m,
    ],
  );
  const tokens = props.isRainyWindow ? getGlimmerDepthTokens(props.appearance) : null;
  const cardStyle = groupedCardStyle(props.appearance, tokens?.line);
  const separatorColor =
    tokens?.line ?? (isDark ? "rgba(255, 255, 255, 0.065)" : "rgba(17, 19, 24, 0.06)");

  if (archivedThreads.length > 0) {
    return (
      <View className="mx-4 mt-1 rounded-[20px] bg-card" style={cardStyle}>
        <View className="overflow-hidden rounded-[20px]">
          {archivedThreads.map((entry, index) => {
            const subtitle = [
              entry.projectLabel,
              gt("Archived", { $context: "thread status, archived session" }),
              entry.environmentLabel,
            ]
              .filter((part): part is string => Boolean(part))
              .join(" · ");
            const timeLabel = relativeTime(
              entry.timestamp,
              Number.isFinite(props.nowMs) ? props.nowMs : undefined,
              m,
            );
            const tint = pickMonogramTint(entry.projectLabel);
            const initial = entry.projectLabel.trim().slice(0, 1).toUpperCase() || "S";
            return (
              <View key={scopedThreadKey(entry.environmentId, entry.threadId)}>
                {index > 0 ? (
                  <View
                    style={{
                      marginLeft: 53,
                      height: 0.5,
                      backgroundColor: separatorColor,
                    }}
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    props.onOpenArchivedThread({
                      environmentId: entry.environmentId,
                      threadId: entry.threadId,
                    });
                  }}
                  className="min-h-[58px] flex-row items-center gap-3 px-3.5 py-3 active:opacity-70"
                >
                  <View
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    className="size-7 shrink-0 items-center justify-center rounded-[9px]"
                    style={{ backgroundColor: isDark ? tint.darkBg : tint.lightBg }}
                  >
                    <AppText
                      maxFontSizeMultiplier={1.4}
                      className="text-xs font-t3-bold"
                      style={{ color: isDark ? tint.darkFg : tint.lightFg }}
                    >
                      {initial}
                    </AppText>
                  </View>
                  <View className="min-w-0 flex-1 gap-0.5">
                    <AppText
                      numberOfLines={1}
                      className="text-[14px] font-t3-medium text-foreground"
                    >
                      {displayThreadTitle(entry.title, m)}
                    </AppText>
                    <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
                      {subtitle}
                    </AppText>
                  </View>
                  <View className="max-w-[34%] flex-row items-center gap-1">
                    <AppText
                      numberOfLines={1}
                      textRole="micro"
                      className="shrink text-foreground-muted"
                      style={GLIMMER_TABULAR_NUM_STYLE}
                    >
                      {timeLabel}
                    </AppText>
                    <SymbolView
                      name="chevron.right"
                      size={10}
                      tintColorClassName="accent-icon-muted"
                    />
                  </View>
                </Pressable>
              </View>
            );
          })}
          {props.onOpenArchive ? (
            <View>
              <View style={{ marginLeft: 14, height: 0.5, backgroundColor: separatorColor }} />
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onOpenArchive?.();
                }}
                className="min-h-[44px] flex-row items-center justify-between px-4 py-2.5 active:opacity-70"
              >
                <AppText textRole="label" className="shrink font-t3-medium text-primary-text">
                  {gt("View all archived sessions")}
                </AppText>
                <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View className="mx-4 mt-1 rounded-[20px] bg-card" style={cardStyle}>
      <View className="overflow-hidden rounded-[20px]">
        {archivedSnapshots.isLoading || archivedSnapshots.error ? (
          <AppText
            accessibilityLiveRegion="polite"
            textRole="caption"
            className="px-4 pt-3 text-foreground-muted"
          >
            {archivedSnapshots.isLoading ? (
              gt("Loading archived sessions…")
            ) : (
              <T>Could not load every archive</T>
            )}
          </AppText>
        ) : null}
        {props.assistantThreadCount > 0 && props.onOpenAssistants ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onOpenAssistants?.();
            }}
            className="min-h-[58px] flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <AppText numberOfLines={1} className="text-[14px] font-t3-medium text-foreground">
                {gt("View Assistants")}
              </AppText>
              <AppText textRole="caption" className="text-foreground-muted">
                {gt("You have {count} assistant chats, shown separately from regular sessions.", {
                  count: props.assistantThreadCount,
                })}
              </AppText>
            </View>
            <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : null}
        {props.onStartNewTask ? (
          <View>
            {props.assistantThreadCount > 0 && props.onOpenAssistants ? (
              <View style={{ marginLeft: 16, height: 0.5, backgroundColor: separatorColor }} />
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onStartNewTask?.();
              }}
              className="min-h-[56px] flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText className="text-sm font-t3-medium text-primary-text">
                  {gt("Start a new session")}
                </AppText>
                {!archivedSnapshots.isLoading && !archivedSnapshots.error ? (
                  <AppText textRole="caption" className="text-foreground-muted">
                    {gt("Other completed sessions will show up right here.")}
                  </AppText>
                ) : null}
              </View>
              <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}
