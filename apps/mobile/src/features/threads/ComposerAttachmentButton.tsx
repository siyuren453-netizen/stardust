import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly onPickMedia: () => Promise<void>;
  readonly onTakePhoto?: () => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const photoIconSize = Math.round((props.size === "large" ? 22 : 19) * scale);
  const cameraIconSize = Math.round((props.size === "large" ? 21 : 18) * scale);
  const hasCameraButton = props.onTakePhoto !== undefined;

  return (
    <View className="flex-row items-center">
      {props.onTakePhoto ? (
        <Pressable
          accessibilityLabel={gt("Take photo")}
          accessibilityRole="button"
          accessibilityState={{ disabled: props.disabled }}
          className="h-[44px] w-[36px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
          hitSlop={4}
          disabled={props.disabled}
          onPress={() => void props.onTakePhoto?.()}
        >
          <SymbolView
            name="camera"
            size={cameraIconSize}
            weight="regular"
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityLabel={gt("Photo Library")}
        accessibilityHint={props.supportsFiles ? gt("Choose Files") : undefined}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled }}
        className={
          hasCameraButton
            ? "h-[44px] w-[36px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
            : "size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
        }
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
    </View>
  );
}
