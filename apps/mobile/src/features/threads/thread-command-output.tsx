import { T, useGT } from "gt-react-native";
import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { TERMINAL_PALETTES, terminalOutputSpans } from "@t3tools/shared/terminalOutput";
import * as Haptics from "expo-haptics";
import type React from "react";
import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";

const FOLLOW_SLACK = 8;

export function useCommandOutputStreaming(environmentId: EnvironmentId): boolean {
  return (
    useServerConfigs().get(environmentId)?.environment.capabilities.commandOutputStreaming === true
  );
}

/** Mount only while useCommandOutputStreaming holds; unmount to stop subscriptions for collapsed rows or other threads. */
export function ThreadCommandOutput(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly themeAppearance: "light" | "dark";
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.themeAppearance);
  const [wrapped, setWrapped] = useState(false);
  const { data, error } = useEnvironmentQuery(
    orchestrationEnvironment.v2.commandOutput({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, itemId: props.itemId },
    }),
  );
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const followRef = useRef(true);
  const text = data?.output.text ?? "";
  const spans = useMemo(
    () => terminalOutputSpans(text, TERMINAL_PALETTES[props.themeAppearance]),
    [text, props.themeAppearance],
  );
  if (text.length === 0) {
    const message = error
      ? gt("Couldn't load output: {error}", { error })
      : data === null
        ? gt("Loading output…")
        : data.running
          ? null
          : gt("No output.");
    return message === null ? null : (
      <Text
        className="pt-1.5 font-mono text-xs leading-normal"
        style={{ color: tokens.codeCardMuted }}
      >
        {message}
      </Text>
    );
  }

  const outputText = (
    <Text
      selectable
      className="font-mono text-xs leading-normal"
      style={[{ color: tokens.codeCardText }, !wrapped ? { flexShrink: 0 } : undefined]}
    >
      {spans.map((span, index) =>
        span.style === null ? (
          span.text
        ) : (
          // Spans are rebuilt from scratch on every update and never reorder.
          // oxlint-disable-next-line react/no-array-index-key
          <Text key={index} style={span.style}>
            {span.text}
          </Text>
        ),
      )}
    </Text>
  );

  return (
    <View className="pt-2">
      <View
        className="mb-1.5 flex-row flex-wrap items-center justify-between gap-x-2 pb-1"
        style={{
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: tokens.codeCardBorder,
        }}
      >
        {data?.output.truncated ? (
          <Text className="shrink font-mono text-2xs" style={{ color: tokens.codeCardMuted }}>
            <T>Earlier output not shown</T>
          </Text>
        ) : (
          <View />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={wrapped ? gt("Disable line wrap") : gt("Wrap lines")}
          accessibilityState={{ selected: wrapped }}
          hitSlop={6}
          onPress={() => {
            void Haptics.selectionAsync();
            setWrapped((current) => !current);
          }}
          className="min-h-[32px] shrink flex-row items-center gap-1.5 px-2.5 py-0.5 active:opacity-65"
          style={{
            borderRadius: 999,
            borderCurve: "continuous",
            backgroundColor: wrapped ? tokens.accentSoft : tokens.codeCardHeaderBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.codeCardBorder,
          }}
        >
          <SymbolView
            name="text.alignleft"
            size={11}
            tintColor={wrapped ? tokens.accentText : tokens.codeCardMuted}
          />
          <Text
            textRole="caption"
            className={wrapped ? "shrink font-t3-medium" : "shrink"}
            style={{ color: wrapped ? tokens.accentText : tokens.codeCardMuted }}
          >
            {wrapped ? gt("Disable line wrap") : gt("Wrap lines")}
          </Text>
        </Pressable>
      </View>
      <ScrollView
        ref={scrollRef}
        nestedScrollEnabled
        directionalLockEnabled
        showsVerticalScrollIndicator
        className="max-h-64"
        contentContainerStyle={{ paddingRight: 8 }}
        scrollEventThrottle={100}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          followRef.current =
            contentSize.height - contentOffset.y - layoutMeasurement.height <= FOLLOW_SLACK;
        }}
        onContentSizeChange={() => {
          if (followRef.current) scrollRef.current?.scrollToEnd({ animated: false });
        }}
      >
        {wrapped ? (
          outputText
        ) : (
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator
            contentContainerStyle={{ flexGrow: 1, paddingBottom: 4 }}
          >
            {outputText}
          </ScrollView>
        )}
      </ScrollView>
    </View>
  );
}
