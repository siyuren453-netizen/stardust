import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { isChineseLocale } from "../../custom/codexQuotaPool";
import { formatNaturalDuration } from "../../custom/quotaPaceModel";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface ThreadChangeFileEntry {
  readonly path: string;
  readonly insertions: number;
  readonly deletions: number;
}

export interface ThreadCheckedFileGroup {
  readonly provider: string | null | undefined;
  readonly iconUrl?: string | null | undefined;
  readonly subtitle?: string | null | undefined;
  readonly items: readonly { readonly path: string; readonly statusLabel: string }[];
}

export interface ThreadChangesSummaryCardProps {
  readonly appearance: MobileThemeAppearance;
  readonly primaryProvider: string | null | undefined;
  readonly primaryIconUrl?: string | null | undefined;
  readonly files: readonly ThreadChangeFileEntry[];
  readonly totalInsertions: number;
  readonly totalDeletions: number;
  readonly checkedGroup?: ThreadCheckedFileGroup | null | undefined;
  readonly subtaskProvider?: string | null | undefined;
  readonly subtaskCount?: number;
  readonly durationMs?: number | null;
  readonly onOpenDiff?: () => void;
  readonly onCopyReply?: () => void;
  readonly onMoreActions?: () => void;
  readonly onOpenDivisionDetails?: () => void;
}

function splitPathParts(fullPath: string): { readonly dir: string; readonly fileName: string } {
  const normalized = fullPath.replaceAll("\\", "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return { dir: "", fileName: normalized };
  return {
    dir: normalized.slice(0, idx),
    fileName: normalized.slice(idx + 1),
  };
}

/**
 * Single-layer "这次改了什么" card + division bar matching 手机-02-会话已完成.html.
 * Diff line counts strictly use neutral gray (tokens.t2).
 */
export function ThreadChangesSummaryCard(props: ThreadChangesSummaryCardProps) {
  const gt = useGT();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const tokens = getGlimmerDepthTokens(props.appearance);

  if (props.files.length === 0) return null;

  const firstDir = splitPathParts(props.files[0]!.path).dir;
  const visibleFiles = props.files.slice(0, 6);

  return (
    <View testID="thread-changes-summary-card" style={{ gap: 8 }}>
      <View
        style={{
          borderRadius: 20,
          backgroundColor: tokens.sheet,
          borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
          borderColor: tokens.line,
          paddingHorizontal: 14,
          paddingTop: 9,
          paddingBottom: 10,
          ...tokens.cardShadow,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingBottom: 6,
            borderBottomWidth: 1,
            borderBottomColor: tokens.line,
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: "600", color: tokens.t1 }}>
            {gt("What changed")}
          </Text>
          {props.onOpenDiff ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("View change details")}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onOpenDiff?.();
              }}
              style={({ pressed }) => ({
                minHeight: 36,
                justifyContent: "center",
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <View
                style={{
                  height: 28,
                  paddingHorizontal: 10,
                  borderRadius: 9999,
                  backgroundColor: tokens.sheet2,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "500", color: tokens.t1 }}>
                  {gt("View details")}
                </Text>
                <Svg width={13} height={13} viewBox="0 0 14 14" fill="none">
                  <Path
                    d="m5.5 3.5 3.5 3.5-3.5 3.5"
                    stroke={tokens.t2}
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </Svg>
              </View>
            </Pressable>
          ) : null}
        </View>

        <View style={{ paddingTop: 7, gap: 4 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View
              style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <ProviderIcon
                provider={props.primaryProvider}
                iconUrl={props.primaryIconUrl}
                size={15}
              />
              <Text style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
                {gt("Edited")}
              </Text>
              {firstDir ? (
                <Text
                  numberOfLines={1}
                  className="font-mono"
                  style={{ flex: 1, fontSize: 12, color: tokens.t3 }}
                >
                  {`· ${firstDir}`}
                </Text>
              ) : null}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {props.totalInsertions > 0 ? (
                <Text
                  className="font-mono"
                  style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}
                >
                  {`+${props.totalInsertions}`}
                </Text>
              ) : null}
              {props.totalDeletions > 0 ? (
                <Text
                  className="font-mono"
                  style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}
                >
                  {`−${props.totalDeletions}`}
                </Text>
              ) : null}
            </View>
          </View>

          {visibleFiles.map((file) => {
            const { fileName } = splitPathParts(file.path);
            return (
              <View
                key={file.path}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  paddingVertical: 2.5,
                }}
              >
                <Text
                  numberOfLines={1}
                  className="font-mono"
                  style={{ flex: 1, fontSize: 13, color: tokens.t2 }}
                >
                  {fileName}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {file.insertions > 0 ? (
                    <Text
                      className="font-mono"
                      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}
                    >
                      {`+${file.insertions}`}
                    </Text>
                  ) : null}
                  {file.deletions > 0 ? (
                    <Text
                      className="font-mono"
                      style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}
                    >
                      {`−${file.deletions}`}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
          {props.files.length > visibleFiles.length ? (
            <Text style={{ fontSize: 12, color: tokens.t3, paddingTop: 2 }}>
              {gt("and {count} more files", { count: props.files.length - visibleFiles.length })}
            </Text>
          ) : null}
        </View>

        {props.checkedGroup && props.checkedGroup.items.length > 0 ? (
          <View
            style={{
              marginTop: 8,
              paddingTop: 8,
              borderTopWidth: 1,
              borderTopColor: tokens.line,
              gap: 4,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <ProviderIcon
                provider={props.checkedGroup.provider}
                iconUrl={props.checkedGroup.iconUrl}
                size={15}
              />
              <Text style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
                {gt("Checked")}
              </Text>
              <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: tokens.t3 }}>
                {`· ${props.checkedGroup.subtitle ?? gt("Read-only check")}`}
              </Text>
            </View>
            {props.checkedGroup.items.slice(0, 3).map((item) => (
              <View
                key={item.path}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  paddingVertical: 2,
                }}
              >
                <Text
                  numberOfLines={1}
                  className="font-mono"
                  style={{ flex: 1, fontSize: 13, color: tokens.t2 }}
                >
                  {item.path}
                </Text>
                <Text style={{ fontSize: 12, color: tokens.t3 }}>{item.statusLabel}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* Division bar: 主做 · 帮查 N 项 · 1 分 14 秒 + Copy + More */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 2,
          minHeight: 34,
        }}
      >
        <Pressable
          accessibilityRole="button"
          disabled={!props.onOpenDivisionDetails}
          onPress={props.onOpenDivisionDetails}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}
        >
          <ProviderIcon provider={props.primaryProvider} iconUrl={props.primaryIconUrl} size={14} />
          <Text style={{ fontSize: 12.5, color: tokens.t2 }}>{gt("Lead")}</Text>
          {props.subtaskCount && props.subtaskCount > 0 ? (
            <>
              <Text style={{ fontSize: 12.5, color: tokens.t3 }}>·</Text>
              {props.subtaskProvider ? (
                <ProviderIcon provider={props.subtaskProvider} size={14} />
              ) : null}
              <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t2 }]}>
                {gt("Assisted {count}", { count: props.subtaskCount })}
              </Text>
            </>
          ) : null}
          {props.durationMs != null && props.durationMs > 0 ? (
            <>
              <Text style={{ fontSize: 12.5, color: tokens.t3 }}>·</Text>
              <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t3 }]}>
                {formatNaturalDuration(props.durationMs, zh)}
              </Text>
            </>
          ) : null}
        </Pressable>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          {props.onCopyReply ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Copy reply")}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onCopyReply?.();
              }}
              style={({ pressed }) => ({
                width: 34,
                height: 34,
                borderRadius: 9999,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
                <Path
                  d="M5.5 5.5h6.4a1.6 1.6 0 0 1 1.6 1.6v4.8a1.6 1.6 0 0 1-1.6 1.6H7.1a1.6 1.6 0 0 1-1.6-1.6V5.5Z"
                  stroke={tokens.t2}
                  strokeWidth={1.45}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Path
                  d="M10.5 5.5V3.9a1.4 1.4 0 0 0-1.4-1.4H3.9a1.4 1.4 0 0 0-1.4 1.4v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"
                  stroke={tokens.t2}
                  strokeWidth={1.45}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </Pressable>
          ) : null}
          {props.onMoreActions ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("More actions")}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onMoreActions?.();
              }}
              style={({ pressed }) => ({
                width: 34,
                height: 34,
                borderRadius: 9999,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
                <Path
                  d="M3.5 8h.01M8 8h.01M12.5 8h.01"
                  stroke={tokens.t2}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
              </Svg>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
