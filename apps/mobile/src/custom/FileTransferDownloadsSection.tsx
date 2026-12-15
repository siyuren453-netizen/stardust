import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import * as Haptics from "expo-haptics";
import { View, StyleSheet, Platform, Pressable, ScrollView } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { Chip } from "../components/ui/Chip";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import {
  DOWNLOADED_FILE_CATEGORY_OPTIONS,
  computeDownloadedFilesTotalBytes,
} from "./downloadedFiles";
import { formatFileTransferSize } from "./fileTransfer";
import { FILE_TRANSFER_LIST_PAGE_SIZE } from "./fileTransferScreenPresentation";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";

export function fileTransferDownloadsSectionContent({
  tokens,
  sharedTopHeader,
  downloadedFiles,
  downloadedTotalBytes,
  downloadsLoading,
  downloadsError,
  downloadsActionBusy,
  clearingDownloads,
  refreshDownloadedFilesNow,
  surface,
  handleClearAllDownloads,
  downloadSearchDraft,
  setDownloadSearchDraft,
  setDownloadsVisibleLimit,
  downloadCategoryCounts,
  downloadCategory,
  setDownloadCategory,
  downloadsFilterActive,
  filteredDownloadedFiles,
  downloadsLoaded,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "downloadedFiles"
  | "downloadedTotalBytes"
  | "downloadsLoading"
  | "downloadsError"
  | "clearingDownloads"
  | "surface"
  | "downloadSearchDraft"
  | "setDownloadSearchDraft"
  | "setDownloadsVisibleLimit"
  | "downloadCategory"
  | "setDownloadCategory"
  | "downloadsLoaded"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    | "tokens"
    | "refreshDownloadedFilesNow"
    | "downloadsActionBusy"
    | "handleClearAllDownloads"
    | "downloadCategoryCounts"
    | "downloadsFilterActive"
    | "filteredDownloadedFiles"
  > & {
    readonly sharedTopHeader: ReturnType<
      typeof useFileTransferScreenHeaderContent
    >["sharedTopHeader"];
  }) {
  const downloadsHeaderElement = (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}
      {downloadsError ? (
        <Notice message={downloadsError} tone="danger" icon="exclamationmark.triangle" />
      ) : null}

      {/* Overview section: total count, storage usage, refresh & clear all */}
      <View
        className={cn("gap-3", !tokens && "rounded-2xl border border-border-subtle bg-card p-4")}
        style={
          tokens
            ? {
                paddingHorizontal: 20,
                paddingTop: 14,
                paddingBottom: 14,
                borderBottomWidth: 1,
                borderBottomColor: tokens.line,
              }
            : { borderWidth: StyleSheet.hairlineWidth }
        }
      >
        <View className="flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center gap-2">
              {!tokens ? (
                <SymbolView
                  name="tray.and.arrow.down"
                  size={15}
                  tintColorClassName="accent-primary"
                />
              ) : null}
              <AppText
                textRole="body"
                className={cn("font-t3-semibold tabular-nums", !tokens && "text-foreground")}
                style={
                  tokens
                    ? [
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 17, lineHeight: 22, fontWeight: "600", color: tokens.t1 },
                      ]
                    : undefined
                }
              >
                {!downloadsLoaded
                  ? null
                  : downloadedFiles.length > 0
                    ? `${downloadedFiles.length} 个文件 · 共 ${formatFileTransferSize(downloadedTotalBytes)}`
                    : "暂无已下载文件 · 共 0 B"}
              </AppText>
            </View>
            <AppText
              textRole="micro"
              className={cn(!tokens && "text-foreground-muted")}
              style={tokens ? { fontSize: 12, lineHeight: 17, color: tokens.t3 } : undefined}
            >
              {Platform.OS === "android"
                ? "保存在系统下载/Glimmer，文件管理器可直接查看，离线也能安装、打开或清理。"
                : "持久化保存在本机，未连接电脑时也能预览、分享或清理。"}
            </AppText>
          </View>
          {downloadsLoading ? (
            <AppActivityIndicator
              size="small"
              color={tokens?.lampText}
              colorClassName={tokens ? undefined : "accent-primary"}
            />
          ) : null}
        </View>

        <View className="flex-row flex-wrap items-center justify-end gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新已下载列表"
            disabled={downloadsLoading || clearingDownloads}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              void refreshDownloadedFilesNow();
            }}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              (downloadsLoading || clearingDownloads) && "opacity-50",
            )}
            style={tokens ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <SymbolView
              name="arrow.clockwise"
              size={13}
              tintColor={tokens?.t2}
              tintColorClassName={tokens ? undefined : "accent-icon-muted"}
            />
            <AppText
              textRole="micro"
              className={cn("font-t3-medium", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              刷新
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空全部已下载文件"
            disabled={downloadedFiles.length === 0 || downloadsActionBusy}
            onPress={handleClearAllDownloads}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              (downloadedFiles.length === 0 || downloadsActionBusy) && "opacity-45",
            )}
            style={
              tokens
                ? { backgroundColor: tokens.statusErrorBg }
                : { borderWidth: StyleSheet.hairlineWidth }
            }
          >
            {clearingDownloads ? (
              <AppActivityIndicator
                size="small"
                color={tokens?.bad}
                colorClassName={tokens ? undefined : "accent-danger-foreground"}
              />
            ) : (
              <SymbolView
                name="trash"
                size={13}
                tintColor={tokens?.bad}
                tintColorClassName={tokens ? undefined : "accent-danger-foreground"}
              />
            )}
            <AppText
              textRole="micro"
              className={cn("font-t3-medium", !tokens && "text-danger-foreground")}
              style={tokens ? { color: tokens.bad } : undefined}
            >
              {clearingDownloads ? "清空中…" : "清空全部"}
            </AppText>
          </Pressable>
        </View>
      </View>

      {/* Search bar & category filter chips when local files exist */}
      {downloadedFiles.length > 0 ? (
        <View
          className="gap-2.5"
          style={
            tokens
              ? {
                  paddingHorizontal: 20,
                  paddingBottom: 12,
                  borderBottomWidth: 1,
                  borderBottomColor: tokens.line,
                }
              : undefined
          }
        >
          <View className="relative justify-center">
            <View
              pointerEvents="none"
              className="absolute left-2.5 z-10 items-center justify-center"
            >
              <SymbolView
                name="magnifyingglass"
                size={14}
                tintColor={tokens?.t3}
                tintColorClassName={tokens ? undefined : "accent-icon-muted"}
              />
            </View>
            <AppTextInput
              accessibilityLabel="搜索已下载文件"
              value={downloadSearchDraft}
              onChangeText={(value) => {
                setDownloadSearchDraft(value);
                setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
              }}
              placeholder="搜索已下载文件名…"
              returnKeyType="search"
              style={[
                {
                  height: 38,
                  paddingLeft: 32,
                  paddingRight: downloadSearchDraft.length > 0 ? 30 : 12,
                  paddingVertical: 0,
                },
                surface.inputStyle,
              ]}
            />
            {downloadSearchDraft.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空已下载搜索"
                onPress={() => {
                  setDownloadSearchDraft("");
                  setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
                }}
                hitSlop={8}
                className="absolute right-2 z-10 p-1"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={15}
                  tintColor={tokens?.t3}
                  tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                />
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-2 py-0.5"
          >
            {DOWNLOADED_FILE_CATEGORY_OPTIONS.map((option) => {
              const count = downloadCategoryCounts[option.id];
              const label =
                option.id === "all" || count === 0 ? option.label : `${option.label} ${count}`;
              return (
                <Chip
                  key={option.id}
                  label={label}
                  selected={downloadCategory === option.id}
                  onPress={() => {
                    if (downloadCategory !== option.id) {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setDownloadCategory(option.id);
                      setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
                    }
                  }}
                />
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {downloadsFilterActive && filteredDownloadedFiles.length > 0 ? (
        <AppText
          textRole="caption"
          className={cn("font-t3-medium tabular-nums", !tokens && "px-1 text-foreground-muted")}
          style={
            tokens
              ? [GLIMMER_TABULAR_NUM_STYLE, { paddingHorizontal: 20, color: tokens.t3 }]
              : undefined
          }
        >
          筛选出 {filteredDownloadedFiles.length} / {downloadedFiles.length} 个文件（共{" "}
          {formatFileTransferSize(computeDownloadedFilesTotalBytes(filteredDownloadedFiles))}）
        </AppText>
      ) : null}
    </View>
  );

  const downloadsEmptyElement = !downloadsLoaded ? (
    downloadsError ? null : (
      <View className="items-center justify-center py-10">
        <AppActivityIndicator
          color={tokens?.lampText}
          colorClassName={tokens ? undefined : "accent-primary"}
        />
      </View>
    )
  ) : downloadedFiles.length === 0 ? (
    <View
      className={cn(
        "items-center gap-2 px-5 py-10",
        !tokens && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <SymbolView
        name="tray.and.arrow.down"
        size={24}
        tintColor={tokens?.t3}
        tintColorClassName={tokens ? undefined : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn("font-t3-semibold", !tokens && "text-foreground")}
        style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
      >
        还没有已下载的文件
      </AppText>
      <AppText
        textRole="caption"
        className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
        style={tokens ? { color: tokens.t3 } : undefined}
      >
        {Platform.OS === "android"
          ? "从「电脑文件」或「中转箱」下载的文件会保存到系统下载/Glimmer，离线也能随时打开、安装或清理。"
          : "从「电脑文件」或「中转箱」下载的文件会持久保存在这里，离线也能随时打开、分享或清理。"}
      </AppText>
    </View>
  ) : (
    <View
      className={cn(
        "items-center gap-2.5 px-5 py-10",
        !tokens && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <SymbolView
        name="magnifyingglass"
        size={24}
        tintColor={tokens?.t3}
        tintColorClassName={tokens ? undefined : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn("font-t3-semibold", !tokens && "text-foreground")}
        style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
      >
        没有匹配的已下载文件
      </AppText>
      {downloadsFilterActive ? (
        tokens ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setDownloadSearchDraft("");
              setDownloadCategory("all");
              setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
            }}
            className="rounded-full px-4 py-2 active:opacity-70"
            style={surface.pillStyle}
          >
            <AppText style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
              重置筛选
            </AppText>
          </Pressable>
        ) : (
          <Button
            label="重置筛选"
            tone="secondary"
            size="compact"
            onPress={() => {
              setDownloadSearchDraft("");
              setDownloadCategory("all");
              setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
            }}
          />
        )
      ) : null}
    </View>
  );

  return { downloadsHeaderElement, downloadsEmptyElement };
}
