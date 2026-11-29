import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly onPickMedia: () => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const photoIconSize = Math.round((props.size === "large" ? 23 : 19) * scale);

  return (
    <Pressable
      accessibilityLabel={gt("Photo Library")}
      accessibilityHint={props.supportsFiles ? gt("Choose Files") : undefined}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      hitSlop={4}
      disabled={props.disabled}
      onPress={() => void props.onPickMedia()}
      onLongPress={
        props.supportsFiles
          ? () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void props.onPickFiles();
            }
          : undefined
      }
      delayLongPress={320}
    >
      <SymbolView
        name="photo"
        size={photoIconSize}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );
}
