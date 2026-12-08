import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { cn } from "../../lib/cn";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useEnvironments } from "../../state/environments";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveHomeGlimmerStatusEnvironment } from "./homeThreadList";

export function HomeGlimmerStatusBar(props: {
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly compact?: boolean | undefined;
  readonly onOpenSystemMetrics?: (() => void) | undefined;
  readonly onOpenEnvironments?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const { environments } = useEnvironments();
  const online =
    resolveHomeGlimmerStatusEnvironment(environments, props.selectedEnvironmentId) !== null;
  const onPress = online ? props.onOpenSystemMetrics : props.onOpenEnvironments;
  const hasMultipleEnvironments = environments.length > 1;
  const selectedEnvironment =
    props.selectedEnvironmentId !== null
      ? (environments.find((entry) => entry.environmentId === props.selectedEnvironmentId) ?? null)
      : null;
  const onlineCount = environments.filter((entry) => entry.connection.phase === "connected").length;
  const selectedHostLabel = selectedEnvironment?.label?.trim() ?? "";

  const label = !hasMultipleEnvironments
    ? props.compact
      ? online
        ? gt("Online", { $context: "compact host status" })
        : gt("Offline", { $context: "compact host status" })
      : online
        ? gt("Host online")
        : gt("Host offline")
    : selectedEnvironment !== null
      ? selectedHostLabel.length > 0
        ? online
          ? gt("{host} online", { host: selectedHostLabel })
          : gt("{host} offline", { host: selectedHostLabel })
        : props.compact
          ? online
            ? gt("Online", { $context: "compact host status" })
            : gt("Offline", { $context: "compact host status" })
          : online
            ? gt("Host online")
            : gt("Host offline")
      : onlineCount > 0
        ? props.compact
          ? `${onlineCount}/${environments.length}`
          : gt("{online}/{total} hosts online", {
              online: onlineCount,
              total: environments.length,
            })
        : props.compact
          ? gt("Offline", { $context: "compact host status" })
          : gt("All {count} hosts offline", { count: environments.length });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={online ? gt("View host performance") : gt("Manage host connections")}
      disabled={onPress === undefined}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress?.();
      }}
      className="min-h-[44px] max-w-full shrink flex-row items-center gap-1.5 active:opacity-70"
    >
      {online ? (
        isRainyWindow ? (
          <GlimmerLampDot appearance={themeAppearance} size="sm" tone="ok" />
        ) : (
          <View className="size-1.5 shrink-0 rounded-full bg-adaptive-emerald-600-400" />
        )
      ) : (
        <View
          className={cn("size-1.5 shrink-0 rounded-full", !isRainyWindow && "bg-foreground-muted")}
          style={
            isRainyWindow
              ? { backgroundColor: getGlimmerDepthTokens(themeAppearance).t3 }
              : undefined
          }
        />
      )}
      <AppText textRole="micro" className="min-w-0 shrink text-foreground-muted" numberOfLines={1}>
        {label}
      </AppText>
      {onPress !== undefined ? (
        <SymbolView name="chevron.right" size={9} tintColorClassName="accent-icon-muted" />
      ) : null}
    </Pressable>
  );
}
