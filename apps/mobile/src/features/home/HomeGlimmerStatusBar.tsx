import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import {
  buildMobileMachineContext,
  resolveRemoteMachineFallbackLabel,
} from "../../lib/machineLabels";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { HomePhoneLocalQuickBar } from "./HomePhoneLocalQuickBar";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";

export type HomeDeviceEnvironment = HomeListFilterMenuEnvironment &
  Pick<WorkspaceEnvironment, "connectionState">;

export interface HomeGlimmerStatusBarProps {
  readonly appearance: MobileThemeAppearance;
  readonly environments: ReadonlyArray<HomeDeviceEnvironment>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly runningThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly attentionThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onOpenEnvironments?: (() => void) | undefined;
  readonly onOpenPhoneLocalControl?: (() => void) | undefined;
  readonly onStartPhoneLocalChat?: (() => void) | undefined;
}

export function HomeGlimmerStatusBar(props: HomeGlimmerStatusBarProps) {
  const gt = useGT();
  const m = useMessages();
  const context = buildMobileMachineContext(
    props.environments.map((environment) => ({
      ...environment,
      connection: { phase: environment.connectionState },
    })),
  );
  const allOffline = context.connectedComputerEnvironments.length === 0;
  const scrollable =
    context.computerEnvironments.length + Number(props.onOpenPhoneLocalControl !== undefined) > 3;
  const cellStyle = scrollable ? { width: 136 } : { flex: 1, minWidth: 0 };
  const runningByEnvironment = new Map<EnvironmentId, number>();
  for (const thread of props.runningThreads) {
    runningByEnvironment.set(
      thread.environmentId,
      (runningByEnvironment.get(thread.environmentId) ?? 0) + 1,
    );
  }
  const attentionEnvironments = new Set(
    props.attentionThreads.map((thread) => thread.environmentId),
  );
  const approvalEnvironments = new Set(
    props.attentionThreads
      .filter((thread) => thread.hasPendingApprovals)
      .map((thread) => thread.environmentId),
  );

  const chips = (
    <>
      {context.computerEnvironments.map((environment) => {
        const { environmentId } = environment;
        const online = environment.connection?.phase === "connected";
        const selected = environmentId === props.selectedEnvironmentId;
        const count = runningByEnvironment.get(environmentId) ?? 0;
        const attention = attentionEnvironments.has(environmentId);
        const title =
          context.environmentLabelById.get(environmentId) ?? resolveRemoteMachineFallbackLabel(m);
        const subtitle = !online
          ? gt("Offline", { $context: "compact host status" })
          : approvalEnvironments.has(environmentId)
            ? m(msg("Needs approval"))
            : attention
              ? gt("Needs your input")
              : count > 0
                ? gt("{running} in progress", { running: count })
                : gt("Idle");
        const manage = props.onOpenEnvironments;
        return (
          <Pressable
            key={environmentId}
            accessibilityRole="button"
            accessibilityLabel={`${title}, ${subtitle}`}
            accessibilityState={{ selected }}
            accessibilityActions={
              manage ? [{ name: "longpress", label: gt("Manage host connections") }] : undefined
            }
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "longpress") manage?.();
            }}
            onLongPress={manage}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              if (allOffline && !selected && manage) {
                manage();
              } else {
                props.onEnvironmentChange(selected ? null : environmentId);
              }
            }}
            className={`min-h-[56px] justify-center gap-1 rounded-[16px] px-2 py-2 active:opacity-70 ${selected ? "bg-primary/10" : ""}`}
            style={cellStyle}
          >
            <View className="flex-row items-center gap-1.5">
              {online ? (
                <GlimmerLampDot
                  appearance={props.appearance}
                  size="sm"
                  tone={count > 0 && !attention ? "ok" : "accent"}
                />
              ) : (
                <View className="size-[7px] shrink-0 rounded-full bg-foreground-muted" />
              )}
              <AppText
                numberOfLines={1}
                className={`min-w-0 shrink text-sm font-t3-semibold ${selected ? "text-primary-text" : "text-foreground"}`}
              >
                {title}
              </AppText>
            </View>
            <AppText numberOfLines={1} className="ps-3 text-[12px] leading-4 text-foreground-muted">
              {subtitle}
            </AppText>
          </Pressable>
        );
      })}
      {props.onOpenPhoneLocalControl ? (
        <HomePhoneLocalQuickBar
          chipStyle={cellStyle}
          onOpenSetup={props.onOpenPhoneLocalControl}
          onStartLocalChat={props.onStartPhoneLocalChat}
        />
      ) : null}
    </>
  );

  if (context.computerEnvironments.length === 0 && !props.onOpenPhoneLocalControl) return null;
  return scrollable ? (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      className="m-2 overflow-hidden rounded-[17px] bg-subtle"
      contentContainerClassName="gap-1"
    >
      {chips}
    </ScrollView>
  ) : (
    <View className="m-2 flex-row gap-1 rounded-[17px] bg-subtle">{chips}</View>
  );
}
