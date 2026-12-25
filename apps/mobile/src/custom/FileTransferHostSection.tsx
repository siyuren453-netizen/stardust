import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";

import { useGT } from "gt-react-native";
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

type HostSectionProps = Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "currentHost"
  | "surface"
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
    | "loadHostDirectoryNow"
    | "handleHostSortChange"
    | "hostTotalCount"
    | "visibleHostEntries"
    | "hostSkippedCount"
  > & {
    readonly sharedTopHeader: ReturnType<
      typeof useFileTransferScreenHeaderContent
    >["sharedTopHeader"];
  };

function HostFsHeader(props: HostSectionProps) {
  const gt = useGT();
  const {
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
    hostCurrentPath,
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
  } = props;

  return (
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
                    borderBottomWidth: StyleSheet.hairlineWidth,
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
                        className="min-h-11 justify-center rounded-lg px-1.5 py-0.5 active:opacity-65"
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

            <View className="flex-row">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Go to parent folder")}
                disabled={hostParentPath === null || hostListLoading}
                onPress={() => {
                  if (hostParentPath !== null) {
                    navigateHostDirectory(hostParentPath);
                  }
                }}
                className={cn(
                  "min-h-11 flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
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
                  {gt("Parent folder")}
                </AppText>
              </Pressable>
            </View>

            <View className="flex-row flex-wrap items-center gap-2">
              <View className="relative min-w-[144px] flex-1 justify-center">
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
                  accessibilityLabel={gt("Search current folder")}
                  value={hostSearchDraft}
                  onChangeText={setHostSearchDraft}
                  placeholder={gt("Search current folder…")}
                  returnKeyType="search"
                  style={[
                    {
                      minHeight: 44,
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
                    accessibilityLabel={gt("Clear search")}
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
                    !tokens && "min-h-11 justify-center rounded-lg px-2.5 py-1.5",
                    !tokens && hostSort === "mtime" && "bg-card",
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
                        (hostSort === "mtime" ? "text-foreground" : "text-foreground-muted"),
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
                    {gt("Newest")}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "name" }}
                  onPress={() => handleHostSortChange("name")}
                  className={cn(
                    !tokens && "min-h-11 justify-center rounded-lg px-2.5 py-1.5",
                    !tokens && hostSort === "name" && "bg-card",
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
                        (hostSort === "name" ? "text-foreground" : "text-foreground-muted"),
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
                    {gt("By name")}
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
              {gt("Large folder. Sorted by name.")}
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
                {hostTotalCount > visibleHostEntries.length
                  ? gt("{total} items ({loaded} loaded)", {
                      total: hostTotalCount,
                      loaded: visibleHostEntries.length,
                    })
                  : gt("{total, plural, one {{total} item} other {{total} items}}", {
                      total: hostTotalCount,
                    })}
                {hostSkippedCount > 0
                  ? ` · ${gt("{count} restricted skipped", { count: hostSkippedCount })}`
                  : ""}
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
}

function HostFsEmpty(props: HostSectionProps) {
  const gt = useGT();
  const {
    tokens,
    hostRootsLoading,
    currentHost,
    hostListLoading,
    hostCurrentPath,
    hostSearchQuery,
  } = props;
  if (hostRootsLoading || currentHost?.rootsError || currentHost?.listError) {
    return null;
  }
  if (hostListLoading) {
    return (
      <View className="items-center justify-center py-10">
        <AppActivityIndicator
          color={tokens?.lampText}
          colorClassName={tokens ? undefined : "accent-primary"}
        />
      </View>
    );
  }
  if (hostCurrentPath.length === 0) return null;
  return (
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
        style={tokens ? { fontSize: 17, color: tokens.t1 } : undefined}
      >
        {hostSearchQuery ? gt("No matching files or folders") : gt("This folder is empty")}
      </AppText>
    </View>
  );
}

export function fileTransferHostSectionContent(props: HostSectionProps) {
  return {
    hostFsHeaderElement: <HostFsHeader {...props} />,
    hostFsEmptyElement: <HostFsEmpty {...props} />,
  };
}
