import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";

const VISIBLE_ACTIVITY_COUNT = 2;

export function HomeGlimmerHeroSection(props: {
  readonly appearance: MobileThemeAppearance;
  readonly attentionThreads: readonly EnvironmentThreadShell[];
  readonly runningThreads: readonly EnvironmentThreadShell[];
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const tokens = getGlimmerDepthTokens(props.appearance);
  const activities = [
    ...props.attentionThreads.map((thread) => ({ thread, waiting: true })),
    ...props.runningThreads.map((thread) => ({ thread, waiting: false })),
  ];
  if (activities.length === 0) return null;
  const extraCount = activities.length - VISIBLE_ACTIVITY_COUNT;
  const visible = expanded ? activities : activities.slice(0, VISIBLE_ACTIVITY_COUNT);

  return (
    <View className="mx-4 mt-1 overflow-hidden rounded-2xl border border-border-subtle bg-card">
      {visible.map(({ thread, waiting }, index) => (
        <Pressable
          key={scopedThreadKey(thread.environmentId, thread.id)}
          accessibilityRole="button"
          onPress={() => props.onSelectThread(thread)}
          className="min-h-[44px] flex-row items-center gap-2.5 px-3 active:opacity-70"
          style={index > 0 ? { borderTopWidth: 1, borderTopColor: tokens.line } : undefined}
        >
          {waiting ? (
            <SymbolView
              name="exclamationmark.circle"
              size={14}
              tintColor={tokens.warn}
              type="monochrome"
            />
          ) : (
            <RunningStatusRing appearance={props.appearance} size={13} strokeWidth={1.8} />
          )}
          <AppText numberOfLines={1} className="flex-1 font-t3-medium text-foreground">
            {displayThreadTitle(thread.title, m)}
          </AppText>
          <AppText
            textRole="micro"
            className="text-foreground-muted"
            style={{ color: waiting ? tokens.warn : tokens.statusLiveColor }}
          >
            {waiting ? gt("Needs your input") : gt("Running")}
          </AppText>
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ))}
      {extraCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="min-h-[44px] flex-row items-center gap-2 px-3 active:opacity-70"
          style={{ borderTopWidth: 1, borderTopColor: tokens.line }}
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
