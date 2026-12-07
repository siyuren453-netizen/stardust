import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import { useArchivedThreadSnapshots } from "../archive/useArchivedThreadSnapshots";
import { selectHomeFallbackArchivedThreads } from "./glimmerHomeHero";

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
  const archivedSnapshots = useArchivedThreadSnapshots(props.environmentIds);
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
  const dividerStyle = tokens ? { borderTopWidth: 1, borderTopColor: tokens.line } : undefined;

  if (archivedThreads.length > 0) {
    return (
      <View
        className="mx-4 mt-1 overflow-hidden rounded-[20px] border border-border-subtle bg-card"
        style={tokens ? { borderColor: tokens.line } : undefined}
      >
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
          return (
            <Pressable
              key={scopedThreadKey(entry.environmentId, entry.threadId)}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                props.onOpenArchivedThread({
                  environmentId: entry.environmentId,
                  threadId: entry.threadId,
                });
              }}
              className={cn(
                "min-h-[58px] flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70",
                index > 0 && !props.isRainyWindow && "border-t border-border-subtle",
              )}
              style={index > 0 ? dividerStyle : undefined}
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <AppText numberOfLines={1} className="text-[14px] font-t3-medium text-foreground">
                  {displayThreadTitle(entry.title, m)}
                </AppText>
                <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
                  {subtitle}
                </AppText>
              </View>
              <View className="shrink-0 flex-row items-center gap-1">
                <AppText
                  numberOfLines={1}
                  textRole="micro"
                  className="text-foreground-muted"
                  style={GLIMMER_TABULAR_NUM_STYLE}
                >
                  {timeLabel}
                </AppText>
                <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
              </View>
            </Pressable>
          );
        })}
        {props.onOpenArchive ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              props.onOpenArchive?.();
            }}
            className={cn(
              "min-h-[44px] flex-row items-center justify-between px-4 py-2.5 active:opacity-70",
              !props.isRainyWindow && "border-t border-border-subtle",
            )}
            style={dividerStyle}
          >
            <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
              {gt("View all archived sessions")}
            </AppText>
            <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View
      className="mx-4 mt-1 overflow-hidden rounded-[20px] border border-border-subtle bg-card"
      style={tokens ? { borderColor: tokens.line } : undefined}
    >
      {props.assistantThreadCount > 0 && props.onOpenAssistants ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onOpenAssistants?.();
          }}
          className="min-h-[58px] flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70"
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText numberOfLines={1} className="text-[14px] font-t3-medium text-foreground">
              {gt("View Assistants")}
            </AppText>
            <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
              {gt("You have {count} assistant chats, shown separately from regular sessions.", {
                count: props.assistantThreadCount,
              })}
            </AppText>
          </View>
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
      {props.onStartNewTask ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onStartNewTask?.();
          }}
          className={cn(
            "min-h-[56px] flex-row items-center justify-between gap-3 px-4 py-3 active:opacity-70",
            props.assistantThreadCount > 0 &&
              props.onOpenAssistants &&
              !props.isRainyWindow &&
              "border-t border-border-subtle",
          )}
          style={
            props.assistantThreadCount > 0 && props.onOpenAssistants ? dividerStyle : undefined
          }
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText numberOfLines={1} className="text-[14px] font-t3-medium text-foreground">
              {gt("Start a new session")}
            </AppText>
            <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
              {gt("Other completed sessions will show up right here.")}
            </AppText>
          </View>
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
    </View>
  );
}
