import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import type { useFileTransferScreenHeaderContent } from "./FileTransferScreenHeader";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { createFileTransferScreenActions } from "./createFileTransferScreenActions";
import type { DropboxFilterCategory } from "./fileTransferScreenPresentation";

function InboxEmpty({
  loading,
  filtered,
  onResetFilters,
}: {
  loading: boolean;
  filtered: boolean;
  onResetFilters: () => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();

  if (loading) {
    return (
      <View
        style={{ alignItems: "center", justifyContent: "center", paddingVertical: 36, gap: 10 }}
      >
        <AppActivityIndicator color={tokens.t2} />
      </View>
    );
  }

  if (filtered) {
    return (
      <View
        style={{
          marginTop: 4,
          borderRadius: 16,
          borderCurve: "continuous",
          backgroundColor: tokens.surfaceCard,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.hairline,
          paddingHorizontal: 22,
          paddingVertical: 24,
          alignItems: "center",
          gap: 10,
        }}
      >
        <SymbolView name="magnifyingglass" size={20} tintColor={tokens.t2} type="monochrome" />
        <AppText style={{ fontSize: 15, fontWeight: "600", color: tokens.t1, textAlign: "center" }}>
          {gt("No matching inbox items")}
        </AppText>
        <Button
          label={gt("Reset filters")}
          tone="secondary"
          size="compact"
          onPress={onResetFilters}
        />
      </View>
    );
  }

  return (
    <View
      style={{
        marginTop: 4,
        borderRadius: 16,
        borderCurve: "continuous",
        backgroundColor: tokens.surfaceCard,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.hairline,
        paddingHorizontal: 22,
        paddingVertical: 28,
        alignItems: "center",
        gap: 8,
      }}
    >
      <View
        style={{
          width: 42,
          height: 42,
          borderRadius: 12,
          borderCurve: "continuous",
          backgroundColor: tokens.surfaceSubtle,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.hairline,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 2,
        }}
      >
        <SymbolView
          name="arrow.left.arrow.right"
          size={18}
          tintColor={tokens.t2}
          type="monochrome"
        />
      </View>
      <AppText style={{ fontSize: 16, fontWeight: "600", color: tokens.t1, textAlign: "center" }}>
        {gt("No transfers yet")}
      </AppText>
      <AppText
        style={{
          fontSize: 13,
          lineHeight: 20,
          color: tokens.t2,
          textAlign: "center",
          maxWidth: 260,
        }}
      >
        {gt("Upload a file or send a text snippet to sync between your phone and computer.")}
      </AppText>
    </View>
  );
}

function DropboxFilterToolbar(props: {
  readonly itemsCount: number;
  readonly filteredCount: number;
  readonly searchDraft: string;
  readonly onChangeSearch: (value: string) => void;
  readonly category: DropboxFilterCategory;
  readonly onChangeCategory: (category: DropboxFilterCategory) => void;
  readonly categoryCounts: Readonly<Record<DropboxFilterCategory, number>>;
  readonly selectionMode: boolean;
  readonly selectedCount: number;
  readonly batchDeleting: boolean;
  readonly onEnterSelectionMode: () => void;
  readonly onExitSelectionMode: () => void;
  readonly onToggleSelectAll: () => void;
  readonly onBatchDelete: () => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  if (props.itemsCount === 0) return null;

  const categories: ReadonlyArray<{ readonly id: DropboxFilterCategory; readonly label: string }> =
    [
      { id: "all", label: gt("All") },
      { id: "image", label: gt("Images") },
      { id: "text", label: gt("Text") },
      { id: "document", label: gt("Documents") },
      { id: "other", label: gt("Other") },
    ];
  const allSelected = props.filteredCount > 0 && props.selectedCount >= props.filteredCount;

  return (
    <View style={{ gap: 8, paddingBottom: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <View
          style={{
            flex: 1,
            minHeight: 42,
            borderRadius: 13,
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            paddingHorizontal: 11,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            backgroundColor: tokens.surfaceCard,
          }}
        >
          <SymbolView name="magnifyingglass" size={15} tintColor={tokens.t3} />
          <AppTextInput
            testID="dropbox-search-input"
            value={props.searchDraft}
            onChangeText={props.onChangeSearch}
            placeholder={gt("Search inbox files or text…")}
            accessibilityLabel={gt("Search inbox")}
            className="min-h-0 flex-1 border-0 bg-transparent px-0 py-0 text-sm"
            style={{ color: tokens.t1, minHeight: 40 }}
          />
          {props.searchDraft.length > 0 ? (
            <Pressable
              testID="dropbox-search-clear"
              accessibilityRole="button"
              accessibilityLabel={gt("Clear search")}
              hitSlop={6}
              onPress={() => props.onChangeSearch("")}
              style={{
                minWidth: 30,
                minHeight: 30,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView name="xmark.circle.fill" size={16} tintColor={tokens.t3} />
            </Pressable>
          ) : null}
        </View>

        <Pressable
          testID="dropbox-selection-toggle"
          accessibilityRole="button"
          accessibilityLabel={props.selectionMode ? gt("Done selecting") : gt("Select items")}
          onPress={props.selectionMode ? props.onExitSelectionMode : props.onEnterSelectionMode}
          style={({ pressed }) => ({
            minHeight: 42,
            paddingHorizontal: 13,
            borderRadius: 13,
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: props.selectionMode ? tokens.inv : tokens.hairline,
            backgroundColor: props.selectionMode ? tokens.inv : tokens.surfaceCard,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <AppText
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: props.selectionMode ? tokens.invInk : tokens.t2,
            }}
          >
            {props.selectionMode ? gt("Done") : gt("Select")}
          </AppText>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
      >
        {categories.map((entry) => {
          const count = props.categoryCounts[entry.id];
          if (entry.id !== "all" && count === 0 && props.category !== entry.id) return null;
          const active = props.category === entry.id;
          return (
            <Pressable
              key={entry.id}
              testID={`dropbox-filter-${entry.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              hitSlop={{ top: 5, bottom: 5 }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onChangeCategory(entry.id);
              }}
              style={({ pressed }) => ({
                minHeight: 34,
                paddingHorizontal: 12,
                borderRadius: 999,
                borderCurve: "continuous",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: active ? tokens.inv : tokens.hairline,
                backgroundColor: active ? tokens.inv : tokens.surfaceCard,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <AppText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  {
                    fontSize: 12.5,
                    fontWeight: active ? "600" : "500",
                    color: active ? tokens.invInk : tokens.t2,
                  },
                ]}
              >
                {entry.label} {count}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      {props.selectionMode ? (
        <View
          testID="dropbox-batch-bar"
          style={{
            borderRadius: 14,
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            backgroundColor: tokens.surfaceCard,
            paddingHorizontal: 12,
            paddingVertical: 8,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            hitSlop={4}
            onPress={props.onToggleSelectAll}
            style={{ minHeight: 36, justifyContent: "center" }}
          >
            <AppText style={{ fontSize: 13, fontWeight: "600", color: tokens.t1 }}>
              {allSelected ? gt("Clear selection") : gt("Select all")}
            </AppText>
          </Pressable>
          <AppText style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t2 }]}>
            {gt("{count} selected", { count: props.selectedCount })}
          </AppText>
          <Pressable
            testID="dropbox-batch-delete"
            accessibilityRole="button"
            disabled={props.selectedCount === 0 || props.batchDeleting}
            hitSlop={4}
            onPress={props.onBatchDelete}
            style={({ pressed }) => ({
              minHeight: 36,
              paddingHorizontal: 12,
              borderRadius: 999,
              borderCurve: "continuous",
              backgroundColor: tokens.statusErrorBg,
              alignItems: "center",
              justifyContent: "center",
              opacity: props.selectedCount === 0 || props.batchDeleting ? 0.4 : pressed ? 0.72 : 1,
            })}
          >
            <AppText style={{ fontSize: 13, fontWeight: "600", color: tokens.bad }}>
              {props.batchDeleting ? gt("Deleting…") : gt("Delete")}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function fileTransferDropboxSectionContent({
  sharedTopHeader,
  currentSync,
  initialLoading,
  items,
  filteredDropboxItems,
  dropboxSearchDraft,
  setDropboxSearchDraft,
  dropboxCategory,
  setDropboxCategory,
  dropboxCategoryCounts,
  dropboxFilterActive,
  resetDropboxFilters,
  dropboxSelectionMode,
  selectedDropboxIds,
  batchDeleting,
  enterDropboxSelectionMode,
  exitDropboxSelectionMode,
  toggleSelectAllDropboxItems,
  handleBatchDeleteDropboxItems,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "currentSync"
  | "initialLoading"
  | "items"
  | "dropboxSearchDraft"
  | "setDropboxSearchDraft"
  | "dropboxCategory"
  | "setDropboxCategory"
  | "dropboxSelectionMode"
  | "selectedDropboxIds"
  | "batchDeleting"
> &
  Pick<
    ReturnType<typeof createFileTransferScreenActions>,
    | "filteredDropboxItems"
    | "dropboxCategoryCounts"
    | "dropboxFilterActive"
    | "resetDropboxFilters"
    | "enterDropboxSelectionMode"
    | "exitDropboxSelectionMode"
    | "toggleSelectAllDropboxItems"
    | "handleBatchDeleteDropboxItems"
  > & {
    readonly sharedTopHeader: ReturnType<
      typeof useFileTransferScreenHeaderContent
    >["sharedTopHeader"];
  }) {
  return {
    dropboxHeaderElement: (
      <View className="gap-2">
        {sharedTopHeader}
        {currentSync?.error ? (
          <Notice message={currentSync.error} tone="danger" icon="exclamationmark.triangle" />
        ) : null}
        <DropboxFilterToolbar
          itemsCount={items.length}
          filteredCount={filteredDropboxItems.length}
          searchDraft={dropboxSearchDraft}
          onChangeSearch={setDropboxSearchDraft}
          category={dropboxCategory}
          onChangeCategory={setDropboxCategory}
          categoryCounts={dropboxCategoryCounts}
          selectionMode={dropboxSelectionMode}
          selectedCount={selectedDropboxIds.size}
          batchDeleting={batchDeleting}
          onEnterSelectionMode={() => enterDropboxSelectionMode()}
          onExitSelectionMode={exitDropboxSelectionMode}
          onToggleSelectAll={toggleSelectAllDropboxItems}
          onBatchDelete={handleBatchDeleteDropboxItems}
        />
      </View>
    ),
    dropboxEmptyElement: currentSync?.error ? null : (
      <InboxEmpty
        loading={initialLoading}
        filtered={dropboxFilterActive && items.length > 0}
        onResetFilters={resetDropboxFilters}
      />
    ),
  };
}
