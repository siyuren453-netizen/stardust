import { useGT } from "gt-react-native";
import { Pressable, Text as RNText, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { type BoardBucket } from "../../custom/panoramicBoard";
import {
  BOARD_HORIZONTAL_INSET,
  TABULAR_NUM_TEXT_STYLE,
  resolveBoardKpiTileColors,
  type BoardKpiTile,
  type BoardSurface,
} from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";

export function BoardKpiGrid(props: {
  readonly tiles: readonly [BoardKpiTile, BoardKpiTile, BoardKpiTile, BoardKpiTile];
  readonly activeBucket: BoardBucket;
  readonly surface: BoardSurface;
  readonly onSelectBucket: (bucket: BoardBucket) => void;
}) {
  const gt = useGT();
  const { tiles, activeBucket, surface } = props;
  const { tokens } = surface;
  const hasFilter = activeBucket !== "all";
  const rows: readonly [
    readonly [BoardKpiTile, BoardKpiTile],
    readonly [BoardKpiTile, BoardKpiTile],
  ] = [
    [tiles[0], tiles[1]],
    [tiles[2], tiles[3]],
  ];

  return (
    <View style={{ marginHorizontal: BOARD_HORIZONTAL_INSET, marginTop: 12, gap: 10 }}>
      {rows.map((row) => (
        <View key={row[0].bucket} style={{ flexDirection: "row", gap: 10 }}>
          {row.map((tile) => {
            const selected = activeBucket === tile.bucket;
            const dimmed = hasFilter && !selected;
            const isLive = tile.tone === "live";
            const colors = resolveBoardKpiTileColors({ tile, selected, surface });

            return (
              <Pressable
                key={tile.bucket}
                accessibilityRole="button"
                accessibilityLabel={
                  tile.totalCount === undefined
                    ? gt("{status}: {count} tasks", { status: tile.label, count: tile.count })
                    : gt("{status}: {count} of {total} tasks", {
                        status: tile.label,
                        count: tile.count,
                        total: tile.totalCount,
                      })
                }
                accessibilityState={{ selected }}
                onPress={() => {
                  triggerLightSelectionHaptic();
                  props.onSelectBucket(tile.bucket);
                }}
                style={[
                  surface.tileStyle,
                  {
                    flex: 1,
                    minHeight: 78,
                    paddingHorizontal: 14,
                    paddingVertical: 11,
                    justifyContent: "space-between",
                    gap: 4,
                    borderColor: colors.borderColor,
                    backgroundColor: colors.backgroundColor,
                  },
                  dimmed ? { opacity: 0.54 } : undefined,
                ]}
                className="active:opacity-75"
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    {isLive && tile.count > 0 ? (
                      <RunningStatusRing
                        appearance={surface.appearance}
                        size={11}
                        strokeWidth={1.7}
                      />
                    ) : (
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: colors.dotColor,
                        }}
                      />
                    )}
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "600",
                        color: colors.labelColor,
                        includeFontPadding: false,
                      }}
                    >
                      {tile.label}
                    </AppText>
                  </View>

                  {tile.badge ? (
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
                        borderRadius: 6,
                        backgroundColor: tokens.seg,
                      }}
                    >
                      <AppText
                        numberOfLines={1}
                        style={{
                          fontSize: 11,
                          lineHeight: 14,
                          fontWeight: "500",
                          color: tokens.t3,
                          includeFontPadding: false,
                        }}
                      >
                        {tile.badge}
                      </AppText>
                    </View>
                  ) : null}
                </View>

                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
                  <RNText
                    numberOfLines={1}
                    style={[
                      TABULAR_NUM_TEXT_STYLE,
                      {
                        fontSize: 24,
                        lineHeight: 28,
                        fontWeight: "700",
                        color: colors.countColor,
                      },
                    ]}
                  >
                    {tile.count}
                  </RNText>
                  {tile.totalCount !== undefined ? (
                    <RNText
                      numberOfLines={1}
                      style={[
                        TABULAR_NUM_TEXT_STYLE,
                        {
                          fontSize: 13,
                          lineHeight: 18,
                          fontWeight: "500",
                          color: tokens.t3,
                        },
                      ]}
                    >
                      / {tile.totalCount}
                    </RNText>
                  ) : null}
                </View>

                <AppText
                  numberOfLines={1}
                  style={{
                    fontSize: 11.5,
                    lineHeight: 15,
                    color: selected ? colors.accentColor : tokens.t3,
                    includeFontPadding: false,
                  }}
                >
                  {tile.subtitle}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
