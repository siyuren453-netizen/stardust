import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { cn } from "../../lib/cn";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { resolveHomeGlimmerHeroSubtitle } from "./glimmerHomeHero";

const VISIBLE_ACTIVITY_COUNT = 2;

export interface HomeGlimmerHeroSectionProps {
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly attentionThreads: readonly EnvironmentThreadShell[];
  readonly runningThreads: readonly EnvironmentThreadShell[];
  readonly projects?: ReadonlyArray<EnvironmentProject> | undefined;
  readonly environmentLabelById?:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>
    | undefined;
  readonly hasMultipleEnvironments?: boolean | undefined;
  readonly getProjectLabel?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}

export function HomeGlimmerHeroSection(props: HomeGlimmerHeroSectionProps) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const isRainyWindow = props.isRainyWindow === true;
  const tokens = isRainyWindow ? getGlimmerDepthTokens(props.appearance) : null;
  const projectByKey = (() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of props.projects ?? []) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  })();
  const activities = [
    ...props.attentionThreads.map((thread) => ({ thread, waiting: true })),
    ...props.runningThreads.map((thread) => ({ thread, waiting: false })),
  ];
  if (activities.length === 0) return null;
  const extraCount = activities.length - VISIBLE_ACTIVITY_COUNT;
  const visible = expanded ? activities : activities.slice(0, VISIBLE_ACTIVITY_COUNT);

  return (
    <View className="mx-4 mt-1 overflow-hidden rounded-2xl border border-border-subtle bg-card">
      {visible.map(({ thread, waiting }, index) => {
        const project =
          projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null;
        const subtitle = resolveHomeGlimmerHeroSubtitle({
          thread,
          project,
          getProjectLabel: props.getProjectLabel,
          environmentLabelById: props.environmentLabelById,
          hasMultipleEnvironments: props.hasMultipleEnvironments,
          resolve: m,
        });
        return (
          <Pressable
            key={scopedThreadKey(thread.environmentId, thread.id)}
            accessibilityRole="button"
            onPress={() => props.onSelectThread(thread)}
            className={cn(
              "min-h-[52px] flex-row items-center gap-2.5 px-3 py-2 active:opacity-70",
              index > 0 && !isRainyWindow && "border-t border-border-subtle",
            )}
            style={
              index > 0 && tokens ? { borderTopWidth: 1, borderTopColor: tokens.line } : undefined
            }
          >
            {waiting ? (
              <SymbolView
                name="exclamationmark.circle"
                size={14}
                tintColor={tokens ? tokens.warn : undefined}
                tintColorClassName={tokens ? undefined : "accent-warning-foreground"}
                type="monochrome"
              />
            ) : (
              <RunningStatusRing appearance={props.appearance} size={13} strokeWidth={1.8} />
            )}
            <View className="min-w-0 flex-1 gap-0.5">
              <AppText numberOfLines={1} className="font-t3-medium text-foreground">
                {displayThreadTitle(thread.title, m)}
              </AppText>
              <AppText numberOfLines={1} textRole="micro" className="text-foreground-muted">
                {subtitle}
              </AppText>
            </View>
            <AppText
              numberOfLines={1}
              textRole="micro"
              className={cn(
                "shrink-0",
                tokens
                  ? "text-foreground-muted"
                  : waiting
                    ? "text-warning-foreground"
                    : "text-adaptive-emerald-600-400",
              )}
              style={tokens ? { color: waiting ? tokens.warn : tokens.statusLiveColor } : undefined}
            >
              {waiting ? gt("Needs your input") : gt("Running")}
            </AppText>
            <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
          </Pressable>
        );
      })}
      {extraCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className={cn(
            "min-h-[44px] flex-row items-center gap-2 px-3 active:opacity-70",
            !isRainyWindow && "border-t border-border-subtle",
          )}
          style={tokens ? { borderTopWidth: 1, borderTopColor: tokens.line } : undefined}
        >
          <AppText textRole="micro" className="flex-1 text-foreground-muted">
            {expanded
              ? gt("Show fewer")
              : gt("Show {count} more active conversations", { count: extraCount })}
          </AppText>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={10}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
