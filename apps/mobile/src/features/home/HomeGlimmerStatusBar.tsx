import type { EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerLampDot } from "../../components/ui/GlimmerLampDot";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useEnvironments } from "../../state/environments";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveHomeGlimmerStatusEnvironment } from "./homeThreadList";

export function HomeGlimmerStatusBar(props: {
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onOpenSystemMetrics?: (() => void) | undefined;
  readonly onOpenEnvironments?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const online =
    resolveHomeGlimmerStatusEnvironment(environments, props.selectedEnvironmentId) !== null;
  const onPress = online ? props.onOpenSystemMetrics : props.onOpenEnvironments;
  const label = online ? gt("Host online") : gt("Host offline");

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
      className="min-h-[44px] shrink-0 flex-row items-center gap-1.5 active:opacity-70"
    >
      {online ? (
        <GlimmerLampDot appearance={themeAppearance} size="sm" tone="ok" />
      ) : (
        <View
          className="size-1.5 rounded-full"
          style={{ backgroundColor: getGlimmerDepthTokens(themeAppearance).t3 }}
        />
      )}
      <AppText textRole="micro" className="text-foreground-muted" numberOfLines={1}>
        {label}
      </AppText>
      {onPress !== undefined ? (
        <SymbolView name="chevron.right" size={9} tintColorClassName="accent-icon-muted" />
      ) : null}
    </Pressable>
  );
}
