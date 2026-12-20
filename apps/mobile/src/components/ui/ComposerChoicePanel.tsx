import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewInstance,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { useHardwareBack } from "../../lib/backHandler";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { OverlayPortal } from "./OverlayPortal";

import { placeComposerPanel } from "./composerChoicePlacement";

export function ComposerChoicePanel(props: {
  readonly title: string;
  readonly anchor: RefObject<ViewInstance | null>;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const insets = useSafeAreaInsets();
  const root = useRef<ViewInstance>(null);
  const [position, setPosition] = useState<ReturnType<typeof placeComposerPanel> | null>(null);
  useHardwareBack(true, () => {
    props.onClose();
    return true;
  });
  const measure = () => {
    root.current?.measureInWindow((left, top, width, height) => {
      props.anchor.current?.measureInWindow((x, y, w, h) => {
        const keyboard = Keyboard.metrics();
        const bottom = keyboard
          ? Math.max(insets.bottom, top + height - keyboard.screenY)
          : insets.bottom;
        if (keyboard && height - bottom - insets.top < 188) Keyboard.dismiss();
        setPosition(
          placeComposerPanel({
            width,
            height,
            top: insets.top,
            bottom,
            insetLeft: insets.left,
            insetRight: insets.right,
            anchorX: x + w / 2 - left,
            anchorY: y - top,
            anchorHeight: h,
          }),
        );
      });
    });
  };
  const keyboardHeight = useKeyboardState((state) => state.height);
  const panel = (
    <View
      key={keyboardHeight}
      ref={root}
      collapsable={false}
      onLayout={measure}
      className="absolute inset-0"
      accessibilityViewIsModal
      onAccessibilityEscape={props.onClose}
    >
      <Pressable
        accessible={false}
        className="absolute inset-0"
        style={{ backgroundColor: tokens.scrim, opacity: 0.54 }}
        onPress={props.onClose}
      />
      {position ? (
        <View
          className="absolute rounded-[16px] px-2 pb-2"
          style={{
            ...position,
            backgroundColor: tokens.surfaceCardSolid,
            ...tokens.cardShadow,
            borderCurve: "continuous",
            borderColor: tokens.hairline,
            borderWidth: StyleSheet.hairlineWidth,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: tokens.isDark ? 0.3 : 0.12,
            elevation: 6,
          }}
        >
          <View className="min-h-[50px] flex-row items-center pl-3">
            <AppText
              accessibilityRole="header"
              numberOfLines={2}
              maxFontSizeMultiplier={1.4}
              className="flex-1 font-t3-semibold text-base"
            >
              {props.title}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close")}
              onPress={props.onClose}
              className="size-[44px] items-center justify-center active:opacity-60"
            >
              <View className="size-7 items-center justify-center rounded-full bg-subtle">
                <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
              </View>
            </Pressable>
          </View>
          <ScrollView
            className="shrink"
            style={{ flexGrow: 0 }}
            keyboardShouldPersistTaps="always"
            bounces={false}
            nestedScrollEnabled
          >
            {props.children}
          </ScrollView>
          {props.footer ? (
            <View
              style={{ borderTopColor: tokens.hairline, borderTopWidth: StyleSheet.hairlineWidth }}
            >
              {props.footer}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
  return Platform.OS === "ios" ? (
    <FullWindowOverlay>{panel}</FullWindowOverlay>
  ) : (
    <OverlayPortal>{panel}</OverlayPortal>
  );
}
