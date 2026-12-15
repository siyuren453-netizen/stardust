import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import { useArchivedThreadSnapshots } from "../archive/useArchivedThreadSnapshots";
import { selectHomeFallbackArchivedThreads } from "./glimmerHomeHero";

export interface HomeRecentFallbackCardProps {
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
  const separator = (
    <View className="ms-3.5 bg-border" style={{ height: StyleSheet.hairlineWidth }} />
  );

  if (archivedThreads.length > 0) {
    return (
      <View className="mx-4 overflow-hidden rounded-2xl bg-card">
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
            <View key={scopedThreadKey(entry.environmentId, entry.threadId)}>
              {index > 0 ? (
                <View
                  className="ms-[46px] bg-border"
                  style={{ height: StyleSheet.hairlineWidth }}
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
                className="min-h-[58px] flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-70"
              >
                <SymbolView name="archivebox" size={20} tintColorClassName="accent-icon-muted" />
                <View className="min-w-0 flex-1 gap-0.5">
                  <AppText numberOfLines={1} className="text-base font-t3-medium text-foreground">
                    {displayThreadTitle(entry.title, m)}
                  </AppText>
                  <AppText numberOfLines={1} textRole="caption" className="text-foreground-muted">
                    {subtitle}
                  </AppText>
                </View>
                <AppText
                  numberOfLines={1}
                  textRole="caption"
                  className="max-w-[30%] text-foreground-muted"
                  style={GLIMMER_TABULAR_NUM_STYLE}
                >
                  {timeLabel}
                </AppText>
              </Pressable>
            </View>
          );
        })}
        {props.onOpenArchive ? (
          <View>
            {separator}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onOpenArchive?.();
              }}
              className="min-h-[44px] flex-row items-center justify-between px-4 py-2.5 active:opacity-70"
            >
              <AppText textRole="footnote" className="shrink font-t3-medium text-foreground">
                {gt("View all archived sessions")}
              </AppText>
              <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View className="mx-4 overflow-hidden rounded-2xl bg-card">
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
            <AppText numberOfLines={1} className="text-base font-t3-medium text-foreground">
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
          {props.assistantThreadCount > 0 && props.onOpenAssistants ? separator : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onStartNewTask?.();
            }}
            className="min-h-[48px] flex-row items-center gap-2 px-3.5 py-2 active:opacity-70"
          >
            <SymbolView name="plus" size={16} tintColorClassName="accent-primary" />
            <AppText className="shrink text-sm font-t3-medium text-primary-text">
              {gt("Start a new session")}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
