import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import type { GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { DrawerMenuButton } from "../layout/workspace/WorkspaceDrawerContext";

export function AssistantHubAndroidHeader(props: {
  readonly showBackButton: boolean;
  readonly onBack?: (() => void) | undefined;
  readonly searchOpen: boolean;
  readonly onToggleSearch: () => void;
  readonly onOpenPresetPicker: () => void;
  readonly depthTokens: GlimmerDepthTokens;
}) {
  const gt = useGT();
  const { depthTokens } = props;

  return (
    <View
      style={{
        paddingHorizontal: 16,
        paddingTop: 4,
        paddingBottom: 6,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
        {props.showBackButton && props.onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Back")}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onBack?.();
            }}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: depthTokens.surfacePill,
              borderWidth: 1,
              borderColor: depthTokens.pillEdge,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <SymbolView name="chevron.left" size={18} tintColor={depthTokens.t1} />
          </Pressable>
        ) : (
          <DrawerMenuButton />
        )}
        <AppText
          accessibilityRole="header"
          numberOfLines={1}
          style={{
            fontSize: 22,
            lineHeight: 28,
            fontWeight: "600",
            letterSpacing: -0.44,
            color: depthTokens.t1,
            flexShrink: 1,
          }}
        >
          {gt("Assistants")}
        </AppText>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Search")}
          onPress={props.onToggleSearch}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: props.searchOpen ? depthTokens.chipActiveBg : depthTokens.surfacePill,
            borderWidth: 1,
            borderColor: depthTokens.pillEdge,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <SymbolView
            name="magnifyingglass"
            size={18}
            tintColor={props.searchOpen ? depthTokens.chipActiveFg : depthTokens.t1}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Add a specialist assistant")}
          onPress={props.onOpenPresetPicker}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: depthTokens.surfacePill,
            borderWidth: 1,
            borderColor: depthTokens.pillEdge,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <SymbolView name="plus" size={18} tintColor={depthTokens.t1} />
        </Pressable>
      </View>
    </View>
  );
}
