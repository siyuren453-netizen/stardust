import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";

import { useGT } from "gt-react-native";
import { View, ScrollView, StyleSheet, Pressable } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Chip } from "../components/ui/Chip";
import { Notice } from "../components/ui/Notice";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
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
  const depthTokens = useGlimmerDepthTokens();
  const tokens = props.tokens ?? depthTokens;
  const {
    sharedTopHeader,
    hostRootsLoading,
    currentHost,
    hostRoots,
    normalizedHostPath,
    navigateHostDirectory,
    hostBreadcrumbs,
    hostParentPath,
    hostListLoading,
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
    <View className="gap-3 pb-3">
      {sharedTopHeader}

      {hostRootsLoading ? (
        <View className="items-center justify-center py-8">
          <AppActivityIndicator color={tokens.t2} />
        </View>
      ) : currentHost?.rootsError ? (
        <Notice message={currentHost.rootsError} tone="danger" icon="exclamationmark.triangle" />
      ) : (
        <>
          {hostRoots.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-2 py-0.5"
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
            className="gap-2.5 p-3"
            style={{
              borderRadius: 16,
              borderCurve: "continuous",
              backgroundColor: tokens.surfaceCard,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: tokens.hairline,
            }}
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
                        <SymbolView name="chevron.right" size={10} tintColor={tokens.t3} />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        disabled={isLast}
                        onPress={() => navigateHostDirectory(crumb.path)}
                        hitSlop={4}
                        className="min-h-10 justify-center rounded-lg px-1.5 py-0.5 active:opacity-65"
                      >
                        <AppText
                          textRole="caption"
                          style={{
                            fontSize: 13,
                            fontWeight: isLast ? "600" : "400",
                            color: isLast ? tokens.t1 : tokens.t3,
                          }}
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
                hitSlop={4}
                className="min-h-9 flex-row items-center gap-1.5 px-3 py-1.5 active:opacity-70"
                style={{
                  borderRadius: 999,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceSubtle,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                  opacity: hostParentPath === null || hostListLoading ? 0.45 : 1,
                }}
              >
                <SymbolView name="arrow.turn.left.up" size={13} tintColor={tokens.t2} />
                <AppText textRole="micro" className="font-t3-medium" style={{ color: tokens.t1 }}>
                  {gt("Parent folder")}
                </AppText>
              </Pressable>
            </View>

            <View className="flex-row flex-wrap items-center gap-2">
              <View
                className="relative min-w-[144px] flex-1 justify-center"
                style={{
                  minHeight: 40,
                  borderRadius: 12,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceSubtle,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                }}
              >
                <View
                  pointerEvents="none"
                  className="absolute left-2.5 z-10 items-center justify-center"
                >
                  <SymbolView name="magnifyingglass" size={14} tintColor={tokens.t3} />
                </View>
                <AppTextInput
                  accessibilityLabel={gt("Search current folder")}
                  value={hostSearchDraft}
                  onChangeText={setHostSearchDraft}
                  placeholder={gt("Search current folder…")}
                  returnKeyType="search"
                  className="min-h-0 border-0 bg-transparent"
                  style={{
                    minHeight: 40,
                    paddingLeft: 32,
                    paddingRight: hostSearchDraft.length > 0 ? 32 : 10,
                    paddingVertical: 0,
                    color: tokens.t1,
                    fontSize: 14,
                  }}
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
                    <SymbolView name="xmark.circle.fill" size={15} tintColor={tokens.t3} />
                  </Pressable>
                ) : null}
              </View>

              <View
                className="flex-row"
                style={{
                  padding: 3,
                  borderRadius: 12,
                  borderCurve: "continuous",
                  backgroundColor: tokens.seg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "mtime" }}
                  hitSlop={{ top: 5, bottom: 5 }}
                  onPress={() => handleHostSortChange("mtime")}
                  style={{
                    minHeight: 34,
                    borderRadius: 9,
                    borderCurve: "continuous",
                    paddingHorizontal: 10,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: hostSort === "mtime" ? tokens.segOn : "transparent",
                  }}
                >
                  <AppText
                    textRole="micro"
                    style={{
                      fontWeight: hostSort === "mtime" ? "600" : "500",
                      color: hostSort === "mtime" ? tokens.t1 : tokens.t2,
                    }}
                  >
                    {gt("Newest")}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "name" }}
                  hitSlop={{ top: 5, bottom: 5 }}
                  onPress={() => handleHostSortChange("name")}
                  style={{
                    minHeight: 34,
                    borderRadius: 9,
                    borderCurve: "continuous",
                    paddingHorizontal: 10,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: hostSort === "name" ? tokens.segOn : "transparent",
                  }}
                >
                  <AppText
                    textRole="micro"
                    style={{
                      fontWeight: hostSort === "name" ? "600" : "500",
                      color: hostSort === "name" ? tokens.t1 : tokens.t2,
                    }}
                  >
                    {gt("By name")}
                  </AppText>
                </Pressable>
              </View>
            </View>
          </View>

          {currentHost?.listError ? (
            <Notice message={currentHost.listError} tone="danger" icon="exclamationmark.triangle" />
          ) : null}

          {hostSort === "mtime" && currentHost?.effectiveSort === "name" && !hostListLoading ? (
            <AppText textRole="caption" className="px-2" style={{ color: tokens.t3 }}>
              {gt("Large folder. Sorted by name.")}
            </AppText>
          ) : null}

          {hostCurrentPath && !currentHost?.listError ? (
            <View className="flex-row items-center justify-between px-1">
              <AppText
                textRole="caption"
                className="font-t3-medium"
                style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12.5, color: tokens.t3 }]}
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
              {hostListLoading ? <AppActivityIndicator size="small" color={tokens.t2} /> : null}
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

function HostFsEmpty(props: HostSectionProps) {
  const gt = useGT();
  const depthTokens = useGlimmerDepthTokens();
  const tokens = props.tokens ?? depthTokens;
  const { hostRootsLoading, currentHost, hostListLoading, hostCurrentPath, hostSearchQuery } =
    props;
  if (hostRootsLoading || currentHost?.rootsError || currentHost?.listError) {
    return null;
  }
  if (hostListLoading) {
    return (
      <View className="items-center justify-center py-10">
        <AppActivityIndicator color={tokens.t2} />
      </View>
    );
  }
  if (hostCurrentPath.length === 0) return null;
  return (
    <View
      className="items-center gap-2 px-5 py-10"
      style={{
        borderRadius: 16,
        borderCurve: "continuous",
        backgroundColor: tokens.surfaceCard,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.hairline,
      }}
    >
      <SymbolView name="folder" size={24} tintColor={tokens.t3} />
      <AppText
        textRole="footnote"
        className="font-t3-semibold"
        style={{ fontSize: 15, color: tokens.t1 }}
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
