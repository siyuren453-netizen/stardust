/* oxlint-disable t3code/no-untranslated-copy -- custom mobile panoramic board filter sheet intentionally uses concise Chinese UI copy */
import * as Haptics from "expo-haptics";
import { ScrollView, StyleSheet, View, Pressable, Text as RNText } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import type { BoardBucket, BoardProjectOption, BoardRange } from "../../custom/panoramicBoard";
import {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  RANGE_OPTIONS,
  TABULAR_NUM_TEXT_STYLE,
  hasBoardFiltersActive,
  type BoardSurface,
  type BoardTabFilters,
} from "./boardHelpers";

const BUCKET_OPTIONS: readonly { readonly value: BoardBucket; readonly label: string }[] = [
  { value: "all", label: "全部状态" },
  { value: "needs_you", label: "待确认" },
  { value: "running", label: "运行中" },
  { value: "error", label: "异常" },
  { value: "done", label: "已完成" },
];

export interface BoardFilterSheetHostOption {
  readonly environmentId: string;
  readonly label: string;
  readonly online: boolean;
}

export interface BoardFilterSheetProps {
  readonly open: boolean;
  readonly filters: BoardTabFilters;
  readonly hostOptions: readonly BoardFilterSheetHostOption[];
  readonly projectOptions: readonly BoardProjectOption[];
  readonly showBucketSection: boolean;
  readonly surface: BoardSurface;
  readonly onChangeRange: (range: BoardRange) => void;
  readonly onChangeBucket: (bucket: BoardBucket) => void;
  readonly onChangeEnvironmentId: (environmentId: string | null) => void;
  readonly onChangeProjectKey: (projectKey: string | null) => void;
  readonly onResetAll: () => void;
  readonly onClose: () => void;
}

function SheetOptionRow(props: {
  readonly label: string;
  readonly trailing?: string | undefined;
  readonly selected: boolean;
  readonly showTopDivider: boolean;
  readonly surface: BoardSurface;
  readonly onPress: () => void;
}) {
  const { tokens } = props.surface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        props.onPress();
      }}
      style={[
        {
          minHeight: MIN_TOUCH_TARGET_HEIGHT,
          paddingHorizontal: 14,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        },
        props.showTopDivider
          ? {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: tokens.line,
            }
          : undefined,
      ]}
      className="active:opacity-70"
    >
      <AppText
        numberOfLines={1}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 15,
          lineHeight: 20,
          fontWeight: props.selected ? "600" : "400",
          color: props.selected ? tokens.lampText : tokens.t1,
          includeFontPadding: false,
        }}
      >
        {props.label}
      </AppText>
      {props.trailing ? (
        <RNText
          numberOfLines={1}
          style={[
            TABULAR_NUM_TEXT_STYLE,
            {
              fontSize: 13,
              lineHeight: 18,
              color: tokens.t3,
            },
          ]}
        >
          {props.trailing}
        </RNText>
      ) : null}
      {props.selected ? (
        <SymbolView name="checkmark" size={14} tintColor={tokens.lampText} weight="semibold" />
      ) : null}
    </Pressable>
  );
}

export function BoardFilterSheet(props: BoardFilterSheetProps) {
  if (!props.open) return null;
  const { surface, filters } = props;
  const { tokens } = surface;
  const hasFilters = hasBoardFiltersActive(filters);

  return (
    <Sheet title="筛选看板任务" onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: BOARD_HORIZONTAL_INSET,
          paddingTop: 12,
          paddingBottom: 36,
          gap: 16,
        }}
      >
        <View style={{ gap: 8 }}>
          <AppText
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "600",
              color: tokens.t2,
              paddingHorizontal: 4,
              includeFontPadding: false,
            }}
          >
            时间范围
          </AppText>
          <View style={[surface.cardStyle, { overflow: "hidden" }]}>
            {RANGE_OPTIONS.map((option, index) => (
              <SheetOptionRow
                key={option.value}
                label={option.label}
                selected={filters.range === option.value}
                showTopDivider={index > 0}
                surface={surface}
                onPress={() => props.onChangeRange(option.value)}
              />
            ))}
          </View>
        </View>

        {props.showBucketSection ? (
          <View style={{ gap: 8 }}>
            <AppText
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: tokens.t2,
                paddingHorizontal: 4,
                includeFontPadding: false,
              }}
            >
              任务状态
            </AppText>
            <View style={[surface.cardStyle, { overflow: "hidden" }]}>
              {BUCKET_OPTIONS.map((option, index) => (
                <SheetOptionRow
                  key={option.value}
                  label={option.label}
                  selected={filters.bucket === option.value}
                  showTopDivider={index > 0}
                  surface={surface}
                  onPress={() => props.onChangeBucket(option.value)}
                />
              ))}
            </View>
          </View>
        ) : null}

        {props.hostOptions.length > 1 ? (
          <View style={{ gap: 8 }}>
            <AppText
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: tokens.t2,
                paddingHorizontal: 4,
                includeFontPadding: false,
              }}
            >
              主机环境
            </AppText>
            <View style={[surface.cardStyle, { overflow: "hidden" }]}>
              <SheetOptionRow
                label="全部主机"
                selected={filters.environmentId === null}
                showTopDivider={false}
                surface={surface}
                onPress={() => props.onChangeEnvironmentId(null)}
              />
              {props.hostOptions.map((host) => (
                <SheetOptionRow
                  key={host.environmentId}
                  label={host.label}
                  trailing={host.online ? "在线" : "离线"}
                  selected={filters.environmentId === host.environmentId}
                  showTopDivider
                  surface={surface}
                  onPress={() =>
                    props.onChangeEnvironmentId(
                      filters.environmentId === host.environmentId ? null : host.environmentId,
                    )
                  }
                />
              ))}
            </View>
          </View>
        ) : null}

        {props.projectOptions.length > 0 ? (
          <View style={{ gap: 8 }}>
            <AppText
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: tokens.t2,
                paddingHorizontal: 4,
                includeFontPadding: false,
              }}
            >
              所属项目
            </AppText>
            <View style={[surface.cardStyle, { overflow: "hidden" }]}>
              <SheetOptionRow
                label="全部项目"
                selected={filters.projectKey === null}
                showTopDivider={false}
                surface={surface}
                onPress={() => props.onChangeProjectKey(null)}
              />
              {props.projectOptions.map((project) => (
                <SheetOptionRow
                  key={project.projectKey}
                  label={project.name}
                  trailing={`${project.count}`}
                  selected={filters.projectKey === project.projectKey}
                  showTopDivider
                  surface={surface}
                  onPress={() =>
                    props.onChangeProjectKey(
                      filters.projectKey === project.projectKey ? null : project.projectKey,
                    )
                  }
                />
              ))}
            </View>
          </View>
        ) : null}

        {hasFilters ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重置当前分页的全部筛选条件"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onResetAll();
              props.onClose();
            }}
            style={{
              minHeight: MIN_TOUCH_TARGET_HEIGHT,
              borderRadius: 14,
              backgroundColor: tokens.statusErrorBg,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 16,
            }}
            className="active:opacity-75"
          >
            <AppText
              style={{
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "600",
                color: tokens.bad,
                includeFontPadding: false,
              }}
            >
              重置全部筛选
            </AppText>
          </Pressable>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
