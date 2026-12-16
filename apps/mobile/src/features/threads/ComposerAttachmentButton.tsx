import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import type { RecentPhotoItem } from "../../lib/recentPhotos";
import { ComposerAttachmentSheet } from "./ComposerAttachmentSheet";

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly remainingSlots?: number;
  readonly onPickMedia: () => Promise<void>;
  readonly onPickVideos?: () => Promise<void>;
  readonly onTakePhoto?: () => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
  readonly dictation?: { readonly label: string; readonly start: () => void } | undefined;
  readonly onAttachRecentPhotos?: (items: ReadonlyArray<RecentPhotoItem>) => Promise<void>;
}) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const [sheetOpen, setSheetOpen] = useState(false);
  const plusIconSize = Math.round((props.size === "large" ? 22 : 20) * scale);

  return (
    <>
      <Pressable
        accessibilityLabel={gt("Add attachment")}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled, expanded: sheetOpen }}
        className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50 android:size-[48px]"
        disabled={props.disabled}
        onPress={() => {
          Keyboard.dismiss();
          void Haptics.selectionAsync();
          setSheetOpen(true);
        }}
      >
        <View className="size-9 items-center justify-center rounded-full bg-subtle">
          <SymbolView
            name="plus"
            size={plusIconSize}
            weight="medium"
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </View>
      </Pressable>
      <ComposerAttachmentSheet
        open={sheetOpen}
        supportsFiles={props.supportsFiles}
        remainingSlots={props.remainingSlots}
        onClose={() => setSheetOpen(false)}
        onPickMedia={props.onPickMedia}
        onPickVideos={props.onPickVideos}
        onTakePhoto={props.onTakePhoto}
        onPickFiles={props.onPickFiles}
        dictation={props.dictation}
        onAttachRecentPhotos={props.onAttachRecentPhotos}
      />
    </>
  );
}
