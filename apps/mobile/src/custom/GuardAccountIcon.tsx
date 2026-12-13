import type { GuardBrand } from "@t3tools/shared/custom/guard";
import { Image } from "react-native";
import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { PROVIDER_CHIP_ICONS } from "../lib/contextChipIcons.generated";

export function GuardAccountIcon({
  provider,
  size = 20,
}: {
  provider: GuardBrand | undefined;
  size?: number;
}) {
  switch (provider) {
    case "antigravity":
      return (
        <Image
          accessibilityIgnoresInvertColors
          source={PROVIDER_CHIP_ICONS.antigravity?.source}
          resizeMode="contain"
          style={{ width: size, height: size }}
        />
      );
    case "codex":
    case "devin":
      return <ProviderIcon provider={provider} size={size} />;
    case "claude":
      return <ProviderIcon provider="claudeAgent" size={size} />;
    default:
      return (
        <SymbolView name="person.crop.circle" size={size} tintColorClassName="accent-icon-muted" />
      );
  }
}
