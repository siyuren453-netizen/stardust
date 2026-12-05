import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  type BoardScreenState,
  type BoardSurface,
} from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";

export function OfflineCachedBanner(props: {
  readonly lastSyncLabel: string;
  readonly refreshing: boolean;
  readonly surface: BoardSurface;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { tokens } = props.surface;
  return (
    <View
      style={{
        marginHorizontal: BOARD_HORIZONTAL_INSET,
        marginTop: 10,
        borderRadius: 14,
        backgroundColor: tokens.statusWarnBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: props.surface.warnBorderColor,
        paddingLeft: 12,
        paddingRight: 6,
        paddingVertical: 4,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <SymbolView name="wifi.slash" size={14} tintColor={tokens.warn} />
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}>
        <AppText
          numberOfLines={1}
          style={{
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "600",
            color: tokens.warn,
            includeFontPadding: false,
          }}
        >
          {gt("Host offline. Showing the last synced data.")}
        </AppText>
        {props.lastSyncLabel ? (
          <AppText
            numberOfLines={1}
            style={{
              fontSize: 11.5,
              lineHeight: 15,
              color: tokens.warn,
              includeFontPadding: false,
            }}
          >
            {gt("Last synced {time}", { time: props.lastSyncLabel })}
          </AppText>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Retry host connection")}
        onPress={() => {
          triggerLightSelectionHaptic();
          props.onRetry();
        }}
        style={{
          minHeight: MIN_TOUCH_TARGET_HEIGHT,
          paddingHorizontal: 10,
          alignItems: "center",
          justifyContent: "center",
        }}
        className="active:opacity-70"
      >
        {props.refreshing ? (
          <AppActivityIndicator color={tokens.warn} />
        ) : (
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "600",
              color: tokens.warn,
              includeFontPadding: false,
            }}
          >
            {gt("Retry")}
          </AppText>
        )}
      </Pressable>
    </View>
  );
}

export function BoardSearchHitBanner(props: {
  readonly query: string;
  readonly hitCount: number;
  readonly surface: BoardSurface;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const { tokens } = props.surface;
  return (
    <View
      style={{
        marginHorizontal: BOARD_HORIZONTAL_INSET,
        marginTop: 8,
        marginBottom: 4,
        paddingLeft: 12,
        paddingRight: 6,
        borderRadius: 12,
        backgroundColor: tokens.statusAccentBg,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
      }}
    >
      <AppText
        numberOfLines={1}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 12.5,
          lineHeight: 17,
          fontWeight: "500",
          color: tokens.lampText,
          includeFontPadding: false,
        }}
      >
        {gt("{count} tasks match {query}", { query: props.query.trim(), count: props.hitCount })}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Clear search")}
        onPress={() => {
          triggerLightSelectionHaptic();
          props.onClear();
        }}
        style={{
          minHeight: MIN_TOUCH_TARGET_HEIGHT,
          paddingHorizontal: 10,
          justifyContent: "center",
        }}
        className="active:opacity-70"
      >
        <AppText
          style={{
            fontSize: 12.5,
            lineHeight: 17,
            fontWeight: "600",
            color: tokens.lampText,
            includeFontPadding: false,
          }}
        >
          {gt("Clear")}
        </AppText>
      </Pressable>
    </View>
  );
}

function BoardSkeletonState(props: { readonly surface: BoardSurface }) {
  const { tokens } = props.surface;
  return (
    <View style={{ paddingHorizontal: BOARD_HORIZONTAL_INSET, paddingTop: 12, gap: 10 }}>
      {[0, 1, 2].map((index) => (
        <View key={index} style={[props.surface.cardStyle, { padding: 14, gap: 10 }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: tokens.seg }} />
            <View style={{ flex: 1, height: 16, borderRadius: 6, backgroundColor: tokens.seg }} />
            <View
              style={{ width: 54, height: 22, borderRadius: 11, backgroundColor: tokens.seg }}
            />
          </View>
          <View
            style={{
              marginLeft: 26,
              width: "68%",
              height: 12,
              borderRadius: 6,
              backgroundColor: tokens.seg,
            }}
          />
          <View
            style={{
              marginLeft: 26,
              width: "44%",
              height: 10,
              borderRadius: 5,
              backgroundColor: tokens.seg,
            }}
          />
        </View>
      ))}
    </View>
  );
}

export function BoardStateEmptyCard(props: {
  readonly state: BoardScreenState;
  readonly activeFilterLabels: readonly string[];
  readonly emptyTitle?: string | undefined;
  readonly emptyDescription?: string | undefined;
  readonly surface: BoardSurface;
  readonly onPairHost: () => void;
  readonly onRetryConnect: () => void;
  readonly onResetFilters: () => void;
}) {
  const gt = useGT();
  const { surface, state } = props;
  const { tokens } = surface;

  if (state === "initial_sync") {
    return <BoardSkeletonState surface={surface} />;
  }

  const config =
    state === "unpaired"
      ? {
          icon: "desktopcomputer" as const,
          title: gt("No environments connected"),
          description: gt(
            "Connect a computer running Glimmer to see tasks, delegations, and collaboration.",
          ),
          actionLabel: gt("Add environment"),
          onAction: props.onPairHost,
        }
      : state === "offline_empty"
        ? {
            icon: "wifi.slash" as const,
            title: gt("Host offline"),
            description: gt("Tasks will appear when the host reconnects."),
            actionLabel: gt("Reconnect"),
            onAction: props.onRetryConnect,
          }
        : state === "filtered_empty"
          ? {
              icon: "line.3.horizontal.decrease.circle" as const,
              title: gt("No matches for these filters"),
              description:
                props.activeFilterLabels.length > 0
                  ? gt("Filters: {filters}", { filters: props.activeFilterLabels.join(" · ") })
                  : gt("Try a wider time range, another status, or a different search."),
              actionLabel: gt("Reset filters"),
              onAction: props.onResetFilters,
            }
          : {
              icon: "square.grid.2x2" as const,
              title: props.emptyTitle ?? gt("No tasks yet"),
              description:
                props.emptyDescription ??
                gt("Start a conversation or task to see its progress here."),
              actionLabel: undefined,
              onAction: undefined,
            };

  return (
    <View
      style={[
        surface.cardStyle,
        {
          marginHorizontal: BOARD_HORIZONTAL_INSET,
          marginTop: 12,
          paddingHorizontal: 20,
          paddingVertical: 28,
          alignItems: "center",
          gap: 8,
        },
      ]}
    >
      <SymbolView name={config.icon} size={24} tintColor={tokens.t3} />
      <AppText
        style={{
          fontSize: 15.5,
          lineHeight: 21,
          fontWeight: "600",
          color: tokens.t1,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        {config.title}
      </AppText>
      <AppText
        style={{
          fontSize: 13,
          lineHeight: 19,
          color: tokens.t3,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        {config.description}
      </AppText>
      {config.actionLabel && config.onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            triggerLightSelectionHaptic();
            config.onAction?.();
          }}
          style={{
            marginTop: 6,
            minHeight: MIN_TOUCH_TARGET_HEIGHT,
            borderRadius: 14,
            paddingHorizontal: 20,
            backgroundColor: tokens.statusAccentBg,
            alignItems: "center",
            justifyContent: "center",
          }}
          className="active:opacity-75"
        >
          <AppText
            style={{
              fontSize: 14,
              lineHeight: 19,
              fontWeight: "600",
              color: tokens.lampText,
              includeFontPadding: false,
            }}
          >
            {config.actionLabel}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
