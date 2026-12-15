import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import {
  buildMobileMachineContext,
  resolveRemoteMachineFallbackLabel,
} from "../../lib/machineLabels";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { connectionTone } from "../connection/connectionTone";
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
  const cellStyle = { flexGrow: 1, minWidth: 84 };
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

  if (context.computerEnvironments.length === 0 && !props.onOpenPhoneLocalControl) return null;
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      className="mx-1.5 my-1"
      contentContainerClassName="grow gap-1"
    >
      {context.computerEnvironments.map((environment) => {
        const { environmentId } = environment;
        const phase = environment.connection?.phase;
        const online = phase === "connected";
        const selected = environmentId === props.selectedEnvironmentId;
        const count = runningByEnvironment.get(environmentId) ?? 0;
        const attention = attentionEnvironments.has(environmentId);
        const title =
          context.environmentLabelById.get(environmentId) ?? resolveRemoteMachineFallbackLabel(m);
        const subtitle =
          phase === "connecting" || phase === "reconnecting"
            ? connectionTone(phase, false, m).label
            : !online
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
            accessibilityHint={
              selected
                ? gt("Clear {host} filter", { host: title })
                : allOffline && manage
                  ? gt("Manage host connections")
                  : undefined
            }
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
            className={`min-h-[44px] justify-center rounded-xl px-2 py-1 active:opacity-70 ${selected ? "bg-primary/10" : ""}`}
            style={cellStyle}
          >
            <View className="flex-row items-center gap-1.5">
              {online ? (
                <GlimmerLampDot
                  appearance={props.appearance}
                  size="sm"
                  tone={attention ? "warn" : "ok"}
                />
              ) : (
                <View className="size-[7px] shrink-0 rounded-full bg-foreground-muted" />
              )}
              <AppText
                numberOfLines={1}
                className={`min-w-0 max-w-44 shrink text-sm font-t3-medium ${selected ? "text-primary-text" : "text-foreground"}`}
              >
                {title}
              </AppText>
              {selected ? (
                <SymbolView name="xmark" size={10} tintColorClassName="accent-primary" />
              ) : null}
            </View>
            <AppText
              numberOfLines={1}
              className={`ps-[13px] text-2xs ${online && attention ? "text-warning-foreground" : "text-foreground-muted"}`}
            >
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
    </ScrollView>
  );
}
