import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import {
  loadRecentPhotos,
  openLimitedPhotosPicker,
  requestRecentPhotoPermission,
  toggleRecentPhotoSelection,
  type RecentPhotoItem,
  type RecentPhotoPermissionState,
} from "../../lib/recentPhotos";

const TILE_SIZE = 88;
const PLACEHOLDER_TILE_KEYS = ["s1", "s2", "s3", "s4"] as const;

export interface ComposerAttachmentSheetProps {
  readonly open: boolean;
  readonly supportsFiles: boolean;
  readonly remainingSlots?: number;
  readonly onClose: () => void;
  readonly onPickMedia: () => Promise<void>;
  readonly onPickVideos?: () => Promise<void>;
  readonly onTakePhoto?: () => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
  readonly dictation?: { readonly label: string; readonly start: () => void } | undefined;
  readonly onAttachRecentPhotos?: (items: ReadonlyArray<RecentPhotoItem>) => Promise<void>;
}

export function ComposerAttachmentSheet(props: ComposerAttachmentSheetProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const tokens = useGlimmerDepthTokens();
  const [loading, setLoading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [permission, setPermission] = useState<RecentPhotoPermissionState>("undetermined");
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [photos, setPhotos] = useState<ReadonlyArray<RecentPhotoItem>>([]);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);
  const [wasOpen, setWasOpen] = useState(props.open);
  const pendingActionRef = useRef<(() => Promise<void> | void) | null>(null);
  const loadRequestIdRef = useRef(0);

  if (wasOpen !== props.open) {
    setWasOpen(props.open);
    if (props.open) {
      setLoading(true);
    } else {
      setLoading(false);
      setSelectedIds([]);
      setAttaching(false);
    }
  }

  const maxSelection = Math.max(0, props.remainingSlots ?? PROVIDER_SEND_TURN_MAX_ATTACHMENTS);

  const refreshLibrary = async (requestPermission: boolean) => {
    const requestId = loadRequestIdRef.current + 1;
    loadRequestIdRef.current = requestId;
    setLoading(true);
    try {
      const snapshot = await loadRecentPhotos({ limit: 24, requestPermission });
      if (loadRequestIdRef.current !== requestId) return;
      setPermission(snapshot.permission);
      setCanAskAgain(snapshot.canAskAgain);
      setPhotos(snapshot.items);
      setSelectedIds((current) =>
        current.filter((id) => snapshot.items.some((item) => item.id === id)),
      );
      setLoading(false);
    } catch {
      if (loadRequestIdRef.current !== requestId) return;
      setPermission("unavailable");
      setCanAskAgain(false);
      setPhotos([]);
      setLoading(false);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads recent photos from the OS media library whenever the bottom sheet opens
  useEffect(() => {
    if (!props.open) {
      loadRequestIdRef.current += 1;
      return;
    }
    const requestId = loadRequestIdRef.current + 1;
    loadRequestIdRef.current = requestId;
    void loadRecentPhotos({ limit: 24, requestPermission: true }).then(
      (snapshot) => {
        if (loadRequestIdRef.current !== requestId) return;
        setPermission(snapshot.permission);
        setCanAskAgain(snapshot.canAskAgain);
        setPhotos(snapshot.items);
        setSelectedIds((current) =>
          current.filter((id) => snapshot.items.some((item) => item.id === id)),
        );
        setLoading(false);
      },
      () => {
        if (loadRequestIdRef.current !== requestId) return;
        setPermission("unavailable");
        setCanAskAgain(false);
        setPhotos([]);
        setLoading(false);
      },
    );
  }, [props.open]);

  const flushPendingAction = () => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action) {
      void action();
    }
  };

  const runAfterClose = (action: () => Promise<void> | void) => {
    if (attaching) return;
    pendingActionRef.current = action;
    props.onClose();
    if (Platform.OS !== "ios") {
      // Android Modal has no onDismiss callback; wait briefly so the modal closes before launching the system picker.
      setTimeout(flushPendingAction, 60);
    }
  };

  const handleTogglePhoto = (id: string) => {
    if (attaching) return;
    const alreadySelected = selectedIds.includes(id);
    if (!alreadySelected && (maxSelection <= 0 || selectedIds.length >= maxSelection)) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Dialog.alert(
        gt("Attachment limit reached"),
        gt("You can attach up to {max} attachments per message.", {
          max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
        }),
      );
      return;
    }
    void Haptics.selectionAsync();
    setSelectedIds((current) => toggleRecentPhotoSelection(current, id, maxSelection));
  };

  const handleConfirmSelected = async () => {
    if (attaching || selectedIds.length === 0) return;
    const selectedItems = selectedIds
      .map((id) => photos.find((entry) => entry.id === id))
      .filter((entry): entry is RecentPhotoItem => entry !== undefined);
    if (selectedItems.length === 0) return;
    if (!props.onAttachRecentPhotos) {
      runAfterClose(props.onPickMedia);
      return;
    }
    setAttaching(true);
    try {
      await props.onAttachRecentPhotos(selectedItems);
      setSelectedIds([]);
      setAttaching(false);
      props.onClose();
    } catch {
      setAttaching(false);
      Dialog.alert(
        gt("Could not attach photo or video"),
        gt("Could not read the selected photos."),
      );
    }
  };

  const handleRequestPermission = async () => {
    const next = await requestRecentPhotoPermission();
    if (next === "granted" || next === "limited") {
      await refreshLibrary(false);
      return;
    }
    setPermission(next);
    if (next === "denied") {
      setCanAskAgain(false);
    }
  };

  const handleManageLimitedAccess = async () => {
    const opened = await openLimitedPhotosPicker();
    if (opened) {
      setTimeout(() => {
        void refreshLibrary(false);
      }, 300);
    }
  };

  const showFilesRow = props.supportsFiles;
  const showVideosRow = props.supportsFiles && props.onPickVideos !== undefined;
  const showActionCard = showFilesRow || showVideosRow || props.dictation !== undefined;
  const hasPhotoAccess = permission === "granted" || permission === "limited";

  return (
    <Modal
      visible={props.open}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={() => {
        if (!attaching) props.onClose();
      }}
      onDismiss={flushPendingAction}
    >
      <View className="flex-1 justify-end" style={{ paddingTop: insets.top }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Close attachment menu")}
          style={[StyleSheet.absoluteFill, { backgroundColor: tokens.scrim }]}
          onPress={() => {
            if (!attaching) props.onClose();
          }}
        />
        <ScrollView
          className="grow-0 overflow-hidden rounded-t-[28px] bg-sheet-solid"
          style={{ borderCurve: "continuous" }}
          contentContainerStyle={{
            paddingLeft: insets.left,
            paddingRight: insets.right,
            paddingTop: 8,
            paddingBottom: Math.max(insets.bottom, 16) + 8,
          }}
          directionalLockEnabled
          alwaysBounceVertical={false}
        >
          <View className="mb-2 min-h-[44px] flex-row flex-wrap items-center justify-between gap-x-2 px-5">
            <AppText accessibilityRole="header" className="shrink font-t3-semibold text-base">
              {gt("Library")}
            </AppText>
            {selectedIds.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Add ({count})", { count: selectedIds.length })}
                disabled={attaching}
                onPress={() => void handleConfirmSelected()}
                className="min-h-[44px] shrink flex-row items-center justify-center gap-1.5 active:opacity-70 disabled:opacity-60"
              >
                {attaching ? <AppActivityIndicator colorClassName="accent-primary" /> : null}
                <AppText className="shrink font-t3-semibold text-base text-primary-text">
                  {attaching ? gt("Adding…") : gt("Add ({count})", { count: selectedIds.length })}
                </AppText>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("View all")}
                disabled={attaching}
                hitSlop={8}
                onPress={() => runAfterClose(props.onPickMedia)}
                className="min-h-[44px] shrink justify-center active:opacity-65"
              >
                <AppText className="font-t3-medium text-base text-primary-text">
                  {gt("View all")}
                </AppText>
              </Pressable>
            )}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
          >
            {props.onTakePhoto ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Take photo")}
                disabled={attaching}
                onPress={() => runAfterClose(props.onTakePhoto!)}
                className="items-center justify-center rounded-[18px] bg-subtle active:opacity-75"
                style={{
                  width: TILE_SIZE,
                  height: TILE_SIZE,
                  borderCurve: "continuous",
                }}
              >
                <SymbolView
                  name="camera"
                  size={26}
                  weight="regular"
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              </Pressable>
            ) : null}

            {loading && photos.length === 0 ? (
              PLACEHOLDER_TILE_KEYS.map((key) => (
                <View
                  key={key}
                  className="rounded-[18px] bg-subtle opacity-70"
                  style={{ width: TILE_SIZE, height: TILE_SIZE, borderCurve: "continuous" }}
                />
              ))
            ) : hasPhotoAccess ? (
              photos.length > 0 ? (
                <>
                  {photos.map((item) => {
                    const selectedIndex = selectedIds.indexOf(item.id);
                    const isSelected = selectedIndex >= 0;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="checkbox"
                        accessibilityLabel={item.filename ?? gt("Recent photo")}
                        accessibilityState={{ checked: isSelected, disabled: attaching }}
                        disabled={attaching}
                        onPress={() => handleTogglePhoto(item.id)}
                        className="overflow-hidden rounded-[18px] bg-subtle active:opacity-90"
                        style={{
                          width: TILE_SIZE,
                          height: TILE_SIZE,
                          borderCurve: "continuous",
                        }}
                      >
                        <ExpoImage
                          source={{ uri: item.previewUri }}
                          style={{ width: TILE_SIZE, height: TILE_SIZE }}
                          contentFit="cover"
                          recyclingKey={item.id}
                          transition={100}
                        />
                        {isSelected ? (
                          <View
                            pointerEvents="none"
                            className="absolute inset-0 rounded-[18px] border-2 border-primary"
                            style={{ borderCurve: "continuous" }}
                          />
                        ) : null}
                        <View
                          pointerEvents="none"
                          className={
                            isSelected
                              ? "absolute top-1.5 right-1.5 size-[22px] items-center justify-center rounded-full bg-primary"
                              : "absolute top-1.5 right-1.5 size-[22px] items-center justify-center rounded-full"
                          }
                          style={
                            isSelected
                              ? undefined
                              : {
                                  backgroundColor: "rgba(0, 0, 0, 0.28)",
                                  borderWidth: 1.5,
                                  borderColor: "rgba(255, 255, 255, 0.92)",
                                }
                          }
                        >
                          {isSelected ? (
                            <AppText className="text-[11px] font-t3-bold text-primary-foreground">
                              {selectedIndex + 1}
                            </AppText>
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })}
                  {permission === "limited" ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Select more photos")}
                      disabled={attaching}
                      onPress={() => void handleManageLimitedAccess()}
                      className="items-center justify-center gap-1 rounded-[18px] bg-subtle px-2 active:opacity-75"
                      style={{
                        width: TILE_SIZE,
                        height: TILE_SIZE,
                        borderCurve: "continuous",
                      }}
                    >
                      <SymbolView
                        name="plus"
                        size={20}
                        weight="medium"
                        tintColorClassName="accent-foreground"
                        type="monochrome"
                      />
                      <AppText
                        className="text-xs font-t3-medium text-foreground-muted"
                        numberOfLines={1}
                      >
                        {gt("More")}
                      </AppText>
                    </Pressable>
                  ) : null}
                </>
              ) : (
                <View
                  className="justify-center rounded-[18px] bg-subtle px-4"
                  style={{ height: TILE_SIZE, minWidth: 200, borderCurve: "continuous" }}
                >
                  <AppText className="text-sm text-foreground-muted">
                    {gt("No recent photos")}
                  </AppText>
                </View>
              )
            ) : (
              <View
                className="justify-center gap-1.5 rounded-[18px] bg-subtle px-4"
                style={{
                  minHeight: TILE_SIZE,
                  paddingVertical: 8,
                  minWidth: 220,
                  maxWidth: 280,
                  borderCurve: "continuous",
                }}
              >
                <AppText className="text-xs text-foreground-muted">
                  {gt("Allow photo access to preview recent photos here.")}
                </AppText>
                {permission === "denied" && !canAskAgain ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void Linking.openSettings()}
                    className="min-h-[44px] justify-center self-start active:opacity-70"
                  >
                    <AppText className="text-xs font-t3-semibold text-primary-text">
                      {gt("Open Settings")}
                    </AppText>
                  </Pressable>
                ) : permission !== "unavailable" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void handleRequestPermission()}
                    className="min-h-[44px] justify-center self-start active:opacity-70"
                  >
                    <AppText className="text-xs font-t3-semibold text-primary-text">
                      {gt("Allow access")}
                    </AppText>
                  </Pressable>
                ) : null}
              </View>
            )}
          </ScrollView>

          {showActionCard ? (
            <View
              className="mx-4 mt-4 overflow-hidden rounded-[18px] bg-subtle"
              style={{ borderCurve: "continuous" }}
            >
              {props.dictation ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={props.dictation.label}
                  disabled={attaching}
                  onPress={() => {
                    if (props.dictation) runAfterClose(props.dictation.start);
                  }}
                  className="min-h-[54px] flex-row items-center gap-3.5 px-4 active:opacity-70"
                >
                  <SymbolView
                    name="mic"
                    size={20}
                    tintColorClassName="accent-foreground"
                    type="monochrome"
                  />
                  <AppText className="min-w-0 flex-1 text-base text-foreground">
                    {props.dictation.label}
                  </AppText>
                </Pressable>
              ) : null}
              {props.dictation && (showFilesRow || showVideosRow) ? (
                <View className="ml-[50px] h-px bg-border/60" />
              ) : null}
              {showFilesRow ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Add files")}
                  disabled={attaching}
                  onPress={() => runAfterClose(props.onPickFiles)}
                  className="min-h-[54px] flex-row items-center gap-3.5 px-4 active:opacity-70"
                >
                  <SymbolView
                    name="paperclip"
                    size={20}
                    weight="regular"
                    tintColorClassName="accent-foreground"
                    type="monochrome"
                  />
                  <AppText className="min-w-0 flex-1 text-base text-foreground">
                    {gt("Add files")}
                  </AppText>
                </Pressable>
              ) : null}
              {showFilesRow && showVideosRow ? (
                <View className="ml-[50px] h-px bg-border/60" />
              ) : null}
              {showVideosRow ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Add videos")}
                  disabled={attaching}
                  onPress={() => runAfterClose(props.onPickVideos!)}
                  className="min-h-[54px] flex-row items-center gap-3.5 px-4 active:opacity-70"
                >
                  <SymbolView
                    name="play.circle"
                    size={20}
                    weight="regular"
                    tintColorClassName="accent-foreground"
                    type="monochrome"
                  />
                  <AppText className="min-w-0 flex-1 text-base text-foreground">
                    {gt("Add videos")}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}
