import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";

export function HomeNewTaskBar(props: { readonly onStartNewTask: () => void }) {
  const gt = useGT();
  const prompt = gt("What would you like Glimmer to do?");
  return (
    <View className="mx-4">
      <GlassSurface style={{ borderRadius: 16 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={prompt}
          onPress={props.onStartNewTask}
          className="min-h-[56px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
        >
          <SymbolView name="plus" size={24} tintColorClassName="accent-primary" />
          <AppText numberOfLines={1} className="flex-1 text-base text-foreground-muted">
            {prompt}
          </AppText>
        </Pressable>
      </GlassSurface>
    </View>
  );
}
