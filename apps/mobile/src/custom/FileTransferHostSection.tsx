import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { View, ScrollView, StyleSheet, Pressable } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Chip } from "../components/ui/Chip";
import { Notice } from "../components/ui/Notice";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { hostRootIconName, normalizePathForCompare } from "./fileTransferScreenPresentation";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";

export function fileTransferHostSectionContent({
  tokens,
  sharedTopHeader,
  hostRootsLoading,
  currentHost,
  hostRoots,
  normalizedHostPath,
  navigateHostDirectory,
  hostBreadcrumbs,
  hostParentPath,
  hostListLoading,
  surface,
  transferBusy,
  hostCurrentPath,
  handleHostUploadDocuments,
  handleHostUploadMedia,
  hostSearchDraft,
  setHostSearchDraft,
  hostQueryRef,
  setHostSearchQuery,
  hostPathRef,
  loadHostDirectoryNow,
  hostSortRef,
  hostSort,
  handleHostSortChange,
  hostTotalCount,
  visibleHostEntries,
  hostSkippedCount,
  hostSearchQuery,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "currentHost"
  | "surface"
  | "transferBusy"
  | "hostSearchDraft"
  | "setHostSearchDraft"
  | "hostQueryRef"
  | "setHostSearchQuery"
  | "hostPathRef"
  | "hostSortRef"
  | "hostSort"
  | "hostSearchQuery"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    | "tokens"
    | "hostRootsLoading"
    | "hostRoots"
    | "normalizedHostPath"
    | "navigateHostDirectory"
    | "hostBreadcrumbs"
    | "hostParentPath"
    | "hostListLoading"
    | "hostCurrentPath"
    | "handleHostUploadDocuments"
    | "handleHostUploadMedia"
    | "loadHostDirectoryNow"
    | "handleHostSortChange"
    | "hostTotalCount"
    | "visibleHostEntries"
    | "hostSkippedCount"
  > & {
    readonly sharedTopHeader: ReturnType<
      typeof useFileTransferScreenHeaderContent
    >["sharedTopHeader"];
  }) {
  const hostFsHeaderElement = (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}

      {hostRootsLoading ? (
        <View className="items-center justify-center py-8">
          <AppActivityIndicator
            color={tokens?.lampText}
            colorClassName={tokens ? undefined : "accent-primary"}
          />
        </View>
      ) : currentHost?.rootsError ? (
        <View style={tokens ? { paddingHorizontal: 16 } : undefined}>
          <Notice message={currentHost.rootsError} tone="danger" icon="exclamationmark.triangle" />
        </View>
      ) : (
        <>
          {hostRoots.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={
                tokens
                  ? { paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 8 }
                  : undefined
              }
              contentContainerClassName={tokens ? undefined : "flex-row items-center gap-2 py-0.5"}
            >
              {hostRoots.map((root) => (
                <Chip
                  key={root.id}
                  label={root.label}
                  icon={hostRootIconName(root)}
                  selected={
                    normalizedHostPath.length > 0 &&
                    normalizedHostPath === normalizePathForCompare(root.path)
                  }
                  onPress={() => navigateHostDirectory(root.path)}
                />
              ))}
            </ScrollView>
          ) : null}

          {/* Breadcrumb, parent folder & upload to current dir */}
          <View
            className={cn(
              "gap-2.5",
              !tokens && "rounded-2xl border border-border-subtle bg-card p-3",
            )}
            style={
              tokens
                ? {
                    paddingHorizontal: 20,
                    paddingTop: 4,
                    paddingBottom: 14,
                    borderBottomWidth: 1,
                    borderBottomColor: tokens.line,
                  }
                : { borderWidth: StyleSheet.hairlineWidth }
            }
          >
            {hostBreadcrumbs.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="flex-row items-center gap-1"
              >
                {hostBreadcrumbs.map((crumb, index) => {
                  const isLast = index === hostBreadcrumbs.length - 1;
                  return (
                    <View key={crumb.path} className="flex-row items-center gap-1">
                      {index > 0 ? (
                        <SymbolView
                          name="chevron.right"
                          size={11}
                          tintColor={tokens?.t4}
                          tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                        />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        disabled={isLast}
                        onPress={() => navigateHostDirectory(crumb.path)}
                        hitSlop={4}
                        className="rounded-lg px-1.5 py-0.5 active:opacity-65"
                      >
                        <AppText
                          textRole="caption"
                          className={cn(
                            !tokens &&
                              (isLast
                                ? "font-t3-semibold text-foreground"
                                : "text-foreground-muted"),
                          )}
                          style={
                            tokens
                              ? {
                                  fontSize: 13,
                                  fontWeight: isLast ? "600" : "400",
                                  color: isLast ? tokens.t1 : tokens.t3,
                                }
                              : undefined
                          }
                        >
                          {crumb.name}
                        </AppText>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            ) : null}

            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="返回上级目录"
                disabled={hostParentPath === null || hostListLoading}
                onPress={() => {
                  if (hostParentPath !== null) {
                    navigateHostDirectory(hostParentPath);
                  }
                }}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
                  !tokens && "rounded-xl border border-border-subtle bg-subtle",
                  (hostParentPath === null || hostListLoading) && "opacity-45",
                )}
                style={tokens ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }}
              >
                <SymbolView
                  name="arrow.turn.left.up"
                  size={13}
                  tintColor={tokens?.t2}
                  tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                />
                <AppText
                  textRole="micro"
                  className={cn("font-t3-medium", !tokens && "text-foreground")}
                  style={tokens ? { color: tokens.t1 } : undefined}
                >
                  返回上级
                </AppText>
              </Pressable>

              <View className="flex-row items-center gap-1.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="上传文件到此目录"
                  disabled={transferBusy || !hostCurrentPath}
                  onPress={() => void handleHostUploadDocuments()}
                  className={cn(
                    "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-75",
                    !tokens && "rounded-xl bg-primary",
                    (transferBusy || !hostCurrentPath) && "opacity-50",
                  )}
                  style={tokens ? surface.invertedButtonStyle : undefined}
                >
                  <SymbolView
                    name="tray.and.arrow.up"
                    size={13}
                    tintColor={tokens?.invInk}
                    tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
                  />
                  <AppText
                    textRole="micro"
                    className={cn("font-t3-semibold", !tokens && "text-primary-foreground")}
                    style={tokens ? { color: tokens.invInk } : undefined}
                  >
                    上传文件
                  </AppText>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="上传照片或视频到此目录"
                  disabled={transferBusy || !hostCurrentPath}
                  onPress={() => void handleHostUploadMedia()}
                  className={cn(
                    "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
                    !tokens && "rounded-xl border border-border-subtle bg-subtle px-2.5",
                    (transferBusy || !hostCurrentPath) && "opacity-50",
                  )}
                  style={tokens ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }}
                >
                  <SymbolView
                    name="photo"
                    size={13}
                    tintColor={tokens?.t2}
                    tintColorClassName={tokens ? undefined : "accent-primary"}
                  />
                  <AppText
                    textRole="micro"
                    className={cn("font-t3-medium", !tokens && "text-primary-text")}
                    style={tokens ? { color: tokens.t1 } : undefined}
                  >
                    传相册
                  </AppText>
                </Pressable>
              </View>
            </View>

            {/* Search & sort */}
            <View className="flex-row items-center gap-2">
              <View className="relative min-w-0 flex-1 justify-center">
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
                  accessibilityLabel="搜索当前目录"
                  value={hostSearchDraft}
                  onChangeText={setHostSearchDraft}
                  placeholder="搜索当前目录…"
                  returnKeyType="search"
                  style={[
                    {
                      height: 36,
                      paddingLeft: 32,
                      paddingRight: hostSearchDraft.length > 0 ? 30 : 10,
                      paddingVertical: 0,
                    },
                    surface.inputStyle,
                  ]}
                />
                {hostSearchDraft.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="清空搜索"
                    onPress={() => {
                      setHostSearchDraft("");
                      hostQueryRef.current = "";
                      setHostSearchQuery("");
                      if (hostPathRef.current) {
                        void loadHostDirectoryNow(hostPathRef.current, "", hostSortRef.current);
                      }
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

              <View
                className={cn(
                  "flex-row",
                  !tokens && "rounded-xl border border-border-subtle bg-subtle p-0.5",
                )}
                style={
                  tokens
                    ? {
                        padding: 2,
                        borderRadius: 14,
                        backgroundColor: tokens.seg,
                      }
                    : { borderWidth: StyleSheet.hairlineWidth }
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "mtime" }}
                  onPress={() => handleHostSortChange("mtime")}
                  className={cn(
                    !tokens && "rounded-lg px-2.5 py-1.5",
                    !tokens && hostSort === "mtime" && "bg-primary",
                  )}
                  style={
                    tokens
                      ? {
                          borderRadius: 12,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          backgroundColor: hostSort === "mtime" ? tokens.segOn : "transparent",
                        }
                      : undefined
                  }
                >
                  <AppText
                    textRole="micro"
                    className={cn(
                      "font-t3-medium",
                      !tokens &&
                        (hostSort === "mtime"
                          ? "text-primary-foreground"
                          : "text-foreground-muted"),
                    )}
                    style={
                      tokens
                        ? {
                            fontWeight: hostSort === "mtime" ? "600" : "500",
                            color: hostSort === "mtime" ? tokens.t1 : tokens.t2,
                          }
                        : undefined
                    }
                  >
                    最新优先
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "name" }}
                  onPress={() => handleHostSortChange("name")}
                  className={cn(
                    !tokens && "rounded-lg px-2.5 py-1.5",
                    !tokens && hostSort === "name" && "bg-primary",
                  )}
                  style={
                    tokens
                      ? {
                          borderRadius: 12,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          backgroundColor: hostSort === "name" ? tokens.segOn : "transparent",
                        }
                      : undefined
                  }
                >
                  <AppText
                    textRole="micro"
                    className={cn(
                      "font-t3-medium",
                      !tokens &&
                        (hostSort === "name" ? "text-primary-foreground" : "text-foreground-muted"),
                    )}
                    style={
                      tokens
                        ? {
                            fontWeight: hostSort === "name" ? "600" : "500",
                            color: hostSort === "name" ? tokens.t1 : tokens.t2,
                          }
                        : undefined
                    }
                  >
                    按名称
                  </AppText>
                </Pressable>
              </View>
            </View>
          </View>

          {currentHost?.listError ? (
            <View style={tokens ? { paddingHorizontal: 16 } : undefined}>
              <Notice
                message={currentHost.listError}
                tone="danger"
                icon="exclamationmark.triangle"
              />
            </View>
          ) : null}

          {hostSort === "mtime" && currentHost?.effectiveSort === "name" && !hostListLoading ? (
            <AppText textRole="caption" className="px-4 text-foreground-muted">
              目录项目过多，当前按名称排序。
            </AppText>
          ) : null}

          {hostCurrentPath && !currentHost?.listError ? (
            <View
              className="flex-row items-center justify-between"
              style={
                tokens
                  ? { paddingHorizontal: 20, paddingTop: 2, paddingBottom: 4 }
                  : { paddingHorizontal: 4 }
              }
            >
              <AppText
                textRole="caption"
                className={cn("tabular-nums font-t3-medium", !tokens && "text-foreground-muted")}
                style={
                  tokens
                    ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t3 }]
                    : undefined
                }
              >
                共 {hostTotalCount} 项
                {hostTotalCount > visibleHostEntries.length
                  ? `（已加载 ${visibleHostEntries.length}）`
                  : ""}
                {hostSkippedCount > 0 ? `（跳过 ${hostSkippedCount} 个无权限项）` : ""}
              </AppText>
              {hostListLoading ? (
                <AppActivityIndicator
                  size="small"
                  color={tokens?.lampText}
                  colorClassName={tokens ? undefined : "accent-primary"}
                />
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </View>
  );

  const hostFsEmptyElement =
    hostRootsLoading ||
    currentHost?.rootsError ||
    currentHost?.listError ? null : hostListLoading ? (
      <View className="items-center justify-center py-10">
        <AppActivityIndicator
          color={tokens?.lampText}
          colorClassName={tokens ? undefined : "accent-primary"}
        />
      </View>
    ) : hostCurrentPath.length > 0 ? (
      <View
        className={cn(
          "items-center gap-2 px-5 py-10",
          !tokens && "rounded-2xl border border-border-subtle bg-card",
        )}
        style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
      >
        <SymbolView
          name="folder"
          size={24}
          tintColor={tokens?.t3}
          tintColorClassName={tokens ? undefined : "accent-icon-muted"}
        />
        <AppText
          textRole="footnote"
          className={cn("font-t3-semibold", !tokens && "text-foreground")}
          style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
        >
          {hostSearchQuery ? "没有匹配的文件或文件夹" : "这个目录是空的"}
        </AppText>
      </View>
    ) : null;

  return { hostFsHeaderElement, hostFsEmptyElement };
}
