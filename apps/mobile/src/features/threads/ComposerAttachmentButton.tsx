import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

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
  const fileIconSize = Math.round((props.size === "large" ? 22 : 18) * scale);

  const photoButton = (
    <Pressable
      accessibilityLabel={gt("Photo Library")}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className={
        props.supportsFiles
          ? "h-[44px] w-[36px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
          : "size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      }
      hitSlop={4}
      disabled={props.disabled}
      onPress={() => void props.onPickMedia()}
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

  if (!props.supportsFiles) {
    return photoButton;
  }

  return (
    <View className="shrink-0 flex-row items-center">
      {photoButton}
      <Pressable
        accessibilityLabel={gt("Choose Files")}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled }}
        className="h-[44px] w-[34px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
        hitSlop={4}
        disabled={props.disabled}
        onPress={() => void props.onPickFiles()}
      >
        <SymbolView
          name="folder"
          size={fileIconSize}
          weight="regular"
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
