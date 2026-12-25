import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";

import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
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

type DownloadsSectionProps = Pick<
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
  };

function DownloadsHeader(props: DownloadsSectionProps) {
  const gt = useGT();
  const {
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
  } = props;
  return (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}
      {downloadsError ? (
        <Notice message={downloadsError} tone="danger" icon="exclamationmark.triangle" />
      ) : null}

      {downloadedFiles.length > 0 || downloadsError ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-3 rounded-2xl bg-grouped-card px-4 py-1.5">
          {downloadedFiles.length > 0 ? (
            <AppText className="font-t3-semibold text-base tabular-nums text-foreground">
              {gt("{count, plural, one {{count} file} other {{count} files}} · {size}", {
                count: downloadedFiles.length,
                size: formatFileTransferSize(downloadedTotalBytes),
              })}
            </AppText>
          ) : null}
          <View className="flex-row flex-wrap items-center gap-1">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Refresh downloaded files")}
              disabled={downloadsLoading || clearingDownloads}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                void refreshDownloadedFilesNow();
              }}
              className="h-11 w-11 items-center justify-center active:opacity-65 disabled:opacity-50"
            >
              {downloadsLoading ? (
                <AppActivityIndicator size="small" />
              ) : (
                <SymbolView
                  name="arrow.clockwise"
                  size={16}
                  tintColorClassName="accent-icon-muted"
                />
              )}
            </Pressable>
            {downloadedFiles.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Clear all downloaded files")}
                disabled={downloadsActionBusy}
                onPress={handleClearAllDownloads}
                className="min-h-11 justify-center px-2 active:opacity-65 disabled:opacity-50"
              >
                <AppText className="text-sm text-danger-foreground">
                  {clearingDownloads ? gt("Clearing…") : gt("Clear all")}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
      {downloadedFiles.length > 0 ? (
        <View
          className="gap-2.5"
          style={
            tokens
              ? {
                  paddingHorizontal: 20,
                  paddingBottom: 12,
                  borderBottomWidth: StyleSheet.hairlineWidth,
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
              accessibilityLabel={gt("Search downloaded files")}
              value={downloadSearchDraft}
              onChangeText={(value) => {
                setDownloadSearchDraft(value);
                setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
              }}
              placeholder={gt("Search downloaded filenames…")}
              returnKeyType="search"
              style={[
                {
                  minHeight: 44,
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
                accessibilityLabel={gt("Clear search")}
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
          {gt("Showing {shown} / {total} files ({size})", {
            shown: filteredDownloadedFiles.length,
            total: downloadedFiles.length,
            size: formatFileTransferSize(computeDownloadedFilesTotalBytes(filteredDownloadedFiles)),
          })}
        </AppText>
      ) : null}
    </View>
  );
}

function DownloadsEmpty(props: DownloadsSectionProps) {
  const gt = useGT();
  const {
    tokens,
    downloadsLoaded,
    downloadsError,
    downloadedFiles,
    downloadsFilterActive,
    surface,
    setDownloadSearchDraft,
    setDownloadCategory,
    setDownloadsVisibleLimit,
  } = props;
  if (!downloadsLoaded) {
    return downloadsError ? null : (
      <View className="items-center justify-center py-10">
        <AppActivityIndicator
          color={tokens?.lampText}
          colorClassName={tokens ? undefined : "accent-primary"}
        />
      </View>
    );
  }
  if (downloadedFiles.length === 0) {
    return (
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
          style={tokens ? { fontSize: 17, color: tokens.t1 } : undefined}
        >
          {gt("No downloaded files yet")}
        </AppText>
        <AppText
          textRole="caption"
          className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
          style={tokens ? { color: tokens.t3 } : undefined}
        >
          {Platform.OS === "android"
            ? gt(
                "Files downloaded from Computer files or Inbox can be opened offline in Downloads/Glimmer.",
              )
            : gt(
                "Files downloaded from Computer files or Inbox can be opened or shared offline here.",
              )}
        </AppText>
      </View>
    );
  }
  return (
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
        style={tokens ? { fontSize: 17, color: tokens.t1 } : undefined}
      >
        {gt("No matching downloaded files")}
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
              {gt("Reset filters")}
            </AppText>
          </Pressable>
        ) : (
          <Button
            label={gt("Reset filters")}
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
}

export function fileTransferDownloadsSectionContent(props: DownloadsSectionProps) {
  return {
    downloadsHeaderElement: <DownloadsHeader {...props} />,
    downloadsEmptyElement: <DownloadsEmpty {...props} />,
  };
}
