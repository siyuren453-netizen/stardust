import { useViewabilityAmount } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import {
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { type ColorValue, View } from "react-native";
import Animated from "react-native-reanimated";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import type { ThreadFeedEntry } from "../../../lib/threadActivity";
import { NativeScrollViewMarker } from "../../../native/NativeScrollViewMarker";
import type { PerfProbe } from "../../development/perf-probe-hooks";
import { THREAD_DISCLOSURE_TRANSITION_MS } from "../thread-work-log";
import { ThreadMediaRetainContext, ThreadMediaVisibleContext } from "../ThreadMarkdownVideo";
import { feedContentEnd } from "./threadFeedDerivations";
import {
  DISCLOSURE_DETAIL_DELAY_MS,
  DISCLOSURE_DETAIL_FADE_MS,
  type DisclosureLayout,
  type ThreadFeedHistoryControls,
} from "./types";

const unsubscribeNothing = () => {};

// The composer and overlays beside the feed keep UIKit from finding it on its own, so
// register it with the screen controller. Header minimization observes this scroll view.
export function ThreadFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} />
    </NativeScrollViewMarker>
  );
}

export function ThreadMediaVisibility(props: {
  readonly rowId: string;
  readonly setRetainedRowId: Dispatch<SetStateAction<string | null>>;
  readonly children: ReactNode;
}) {
  const { rowId, setRetainedRowId } = props;
  const [visible, setVisible] = useState(false);
  useViewabilityAmount<ThreadFeedEntry>(
    useCallback((token) => setVisible(token.sizeVisible > 0), []),
  );
  const retain = useCallback(
    (retained: boolean) =>
      setRetainedRowId((current) => (retained ? rowId : current === rowId ? null : current)),
    [rowId, setRetainedRowId],
  );
  return (
    <ThreadMediaRetainContext value={retain}>
      <ThreadMediaVisibleContext value={visible}>{props.children}</ThreadMediaVisibleContext>
    </ThreadMediaRetainContext>
  );
}

export function DisclosureRow(props: {
  itemKey: string;
  index: number;
  layout: DisclosureLayout | null;
  children: ReactNode;
}) {
  const { itemKey, layout } = props;
  const previous = layout?.positions.get(itemKey);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!layout || layout.playing || previous === undefined) return unsubscribeNothing;
      const state = layout.list.getState();
      const stops = [
        state.listenToPosition(itemKey, notify),
        state.listen("totalSize", notify),
        state.listen("isAtEnd", notify),
        state.listen("isFollowingEnd", notify),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
    [itemKey, layout, previous],
  );
  // Rows hold their old screen spot relative to whatever stays still: the content end
  // while the feed sits at the bottom (end follow, or a collapse that clamps the scroll),
  // otherwise the anchored disclosure row.
  const getOffset = () => {
    if (!layout || layout.playing || previous === undefined) return 0;
    const state = layout.list.getState();
    const position = state.positionAtIndex(props.index);
    if (position === undefined) return 0;
    if (state.isFollowingEnd || state.isAtEnd) {
      const end = feedContentEnd(state);
      return end === undefined ? 0 : previous - layout.anchorToEnd - (position - end);
    }
    if (previous <= 0) return 0;
    const anchor = state.positionAtIndex(layout.anchorIndex);
    return anchor === undefined ? 0 : previous - (position - anchor);
  };
  const offset = useSyncExternalStore(subscribe, getOffset, getOffset);
  const entering = !!layout && previous === undefined;
  return (
    <Animated.View
      collapsable={false}
      style={
        layout
          ? {
              opacity: entering && !layout.playing ? 0 : 1,
              transform: [{ translateY: offset }],
              transitionProperty: layout?.playing ? (entering ? "opacity" : "transform") : "none",
              transitionDuration: entering
                ? DISCLOSURE_DETAIL_FADE_MS
                : THREAD_DISCLOSURE_TRANSITION_MS,
              transitionDelay: entering ? DISCLOSURE_DETAIL_DELAY_MS : 0,
              transitionTimingFunction: "ease-out",
            }
          : undefined
      }
    >
      {props.children}
    </Animated.View>
  );
}

/** Tells mobile:metrics' probe the commit that first showed this thread's rows. */
export function PerfContentMark(props: { readonly probe: PerfProbe; readonly thread: string }) {
  const { probe, thread } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports the visible commit to the dev-only perf probe
  useLayoutEffect(() => probe.contentShown(thread), [probe, thread]);
  return null;
}

export function ThreadFeedPlaceholder(props: {
  readonly bottomInset: number;
  readonly detail: string;
  readonly horizontalPadding: number;
  readonly title: string;
  readonly topInset: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 24,
      }}
    >
      <View className="max-w-[320px] items-center gap-2">
        <Text className="text-center font-t3-bold text-lg text-foreground">{props.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-secondary">
          {props.detail}
        </Text>
      </View>
    </View>
  );
}

export function ThreadFeedLoadEarlierControl(
  props: ThreadFeedHistoryControls & { readonly mutedColor: ColorValue },
) {
  const gt = useGT();
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <View className="mb-3 items-center gap-1.5 px-2">
      {props.hasMoreHistory ? (
        <View className="self-center">
          <Button
            label={props.loading ? gt("Loading earlier activity…") : gt("Load earlier activity")}
            tone="secondary"
            accessibilityLabel={gt("Load earlier activity")}
            disabled={props.loading}
            onPress={props.onLoadEarlier}
            icon="chevron.up"
            loading={props.loading}
          />
        </View>
      ) : null}
      {props.error !== null ? (
        <Text className="text-center text-xs" style={{ color: props.mutedColor }}>
          {props.error}
        </Text>
      ) : null}
    </View>
  );
}
