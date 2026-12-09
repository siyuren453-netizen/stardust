import { useGT } from "gt-react-native";

import { type AssistantPreset } from "@t3tools/contracts";

import * as Haptics from "expo-haptics";

import { Modal, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";

import { AssistantAvatarSvg, type CreateAssistantPayload } from "../../custom/AssistantHubPanel";
import { buildMobileAssistantCards } from "../../custom/assistantProfiles";

import { GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";

import type { GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";

interface AssistantHubMenuSurfaceProps {
  readonly depthTokens: GlimmerDepthTokens;
  readonly presetSheetStyle: ViewStyle;
  readonly presetScrimColor: string;
  readonly bottomInset: number;
}

export function AssistantPresetPicker({
  depthTokens,
  presetSheetStyle,
  presetScrimColor,
  bottomInset,
  presetPickerOpen,
  closePresetPicker,
  presets,
  creatingPreset,
  themeAppearance,
  handleCreateAssistant,
  onOpenTemplates,
  onOpenImport,
}: AssistantHubMenuSurfaceProps & {
  readonly presetPickerOpen: boolean;
  readonly closePresetPicker: () => void;
  readonly presets: ReturnType<typeof buildMobileAssistantCards>["presets"];
  readonly creatingPreset: AssistantPreset | null;
  readonly themeAppearance: "light" | "dark";
  readonly handleCreateAssistant: (payload: CreateAssistantPayload) => Promise<void>;
  readonly onOpenTemplates?: (() => void) | undefined;
  readonly onOpenImport?: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <Modal
      visible={presetPickerOpen}
      transparent
      animationType="fade"
      onRequestClose={closePresetPicker}
    >
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: presetScrimColor }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Close specialist assistant menu")}
          onPress={closePresetPicker}
          style={{ flex: 1 }}
        />
        <View
          style={[
            presetSheetStyle,
            {
              maxHeight: "76%",
              paddingTop: 10,
              paddingBottom: Math.max(bottomInset + 18, 28),
            },
          ]}
        >
          <View style={{ alignItems: "center", paddingBottom: 14 }}>
            <View
              style={{
                width: 36,
                height: 5,
                borderRadius: 3,
                backgroundColor: depthTokens.t4,
              }}
            />
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 20,
              paddingBottom: 12,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <AppText
                style={{
                  fontSize: 22,
                  lineHeight: 28,
                  fontWeight: "700",
                  color: depthTokens.t1,
                  includeFontPadding: false,
                }}
              >
                {gt("Add a specialist assistant")}
              </AppText>
              {presets.length > 0 ? (
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "500",
                      color: depthTokens.t3,
                    },
                  ]}
                >
                  {presets.length}
                </AppText>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close")}
              onPress={closePresetPicker}
              hitSlop={8}
              style={({ pressed }) => ({
                width: 30,
                height: 30,
                borderRadius: 15,
                backgroundColor: depthTokens.sheet2,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <SymbolView name="xmark" size={14} tintColor={depthTokens.t2} />
            </Pressable>
          </View>

          {presets.length === 0 ? (
            <View style={{ alignItems: "center", paddingHorizontal: 20, paddingVertical: 32 }}>
              <AppText style={{ fontSize: 14, color: depthTokens.t2 }}>
                {gt("All built-in specialist assistants have been added")}
              </AppText>
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false}>
              {presets.map((card, index) => {
                const isCreating = creatingPreset === card.preset;
                return (
                  <View key={card.key}>
                    {index > 0 ? (
                      <View
                        style={{
                          marginLeft: 74,
                          height: 1,
                          backgroundColor: depthTokens.line,
                        }}
                      />
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Create and open {name}", { name: card.name })}
                      disabled={creatingPreset !== null}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        void handleCreateAssistant({
                          preset: card.preset,
                          name: card.name,
                          profile: card.profile,
                        });
                      }}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 14,
                        paddingVertical: 12,
                        paddingHorizontal: 20,
                        opacity: creatingPreset !== null && !isCreating ? 0.55 : pressed ? 0.6 : 1,
                      })}
                    >
                      <AssistantAvatarSvg
                        preset={card.preset}
                        slotIndex={index}
                        appearance={themeAppearance}
                        eyeColor={depthTokens.sheet}
                        size={40}
                        hideStatusDot
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <AppText
                          numberOfLines={1}
                          style={{
                            fontSize: 17,
                            lineHeight: 22,
                            fontWeight: "500",
                            color: depthTokens.t1,
                            includeFontPadding: false,
                          }}
                        >
                          {card.name}
                        </AppText>
                        <AppText
                          numberOfLines={1}
                          style={{
                            marginTop: 1,
                            fontSize: 13,
                            lineHeight: 18,
                            fontWeight: "400",
                            color: depthTokens.t2,
                            includeFontPadding: false,
                          }}
                        >
                          {card.role}
                        </AppText>
                      </View>
                      <View
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 15,
                          borderWidth: 1.5,
                          borderColor: depthTokens.t4,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        {isCreating ? (
                          <AppActivityIndicator color={depthTokens.t2} />
                        ) : (
                          <SymbolView name="plus" size={14} tintColor={depthTokens.t2} />
                        )}
                      </View>
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
          )}
          {onOpenTemplates || onOpenImport ? (
            <View
              style={{
                flexDirection: "row",
                gap: 8,
                paddingHorizontal: 20,
                paddingTop: 12,
                borderTopWidth: 1,
                borderTopColor: depthTokens.line,
              }}
            >
              {onOpenTemplates ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    closePresetPicker();
                    onOpenTemplates();
                  }}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 40,
                    borderRadius: 12,
                    backgroundColor: depthTokens.surfaceSubtle,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 12,
                    opacity: pressed ? 0.72 : 1,
                  })}
                >
                  <AppText
                    style={{
                      fontSize: 13.5,
                      fontWeight: "500",
                      color: depthTokens.t1,
                    }}
                  >
                    {gt("24 Bot templates")}
                  </AppText>
                </Pressable>
              ) : null}
              {onOpenImport ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    closePresetPicker();
                    onOpenImport();
                  }}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 40,
                    borderRadius: 12,
                    backgroundColor: depthTokens.surfaceSubtle,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 12,
                    opacity: pressed ? 0.72 : 1,
                  })}
                >
                  <AppText
                    style={{
                      fontSize: 13.5,
                      fontWeight: "500",
                      color: depthTokens.t1,
                    }}
                  >
                    {gt("Import Bot")}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

export function AssistantActionsMenu({
  depthTokens,
  presetSheetStyle,
  presetScrimColor,
  bottomInset,
  title,
  options,
  onClose,
}: AssistantHubMenuSurfaceProps & {
  readonly title: string;
  readonly options: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly icon: AppSymbolName;
    readonly destructive: boolean;
    readonly onPress: () => void;
  }>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: presetScrimColor }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Close assistant actions")}
          onPress={onClose}
          style={{ flex: 1 }}
        />
        <View
          style={[
            presetSheetStyle,
            {
              paddingTop: 10,
              paddingBottom: Math.max(bottomInset + 16, 24),
            },
          ]}
        >
          <View style={{ alignItems: "center", paddingBottom: 12 }}>
            <View
              style={{
                width: 36,
                height: 5,
                borderRadius: 3,
                backgroundColor: depthTokens.t4,
              }}
            />
          </View>
          <AppText
            numberOfLines={1}
            style={{
              paddingHorizontal: 20,
              paddingBottom: 10,
              fontSize: 17,
              lineHeight: 22,
              fontWeight: "600",
              color: depthTokens.t1,
              includeFontPadding: false,
            }}
          >
            {title}
          </AppText>
          {options.map((option, index) => (
            <View key={option.id}>
              {index > 0 ? (
                <View
                  style={{
                    marginHorizontal: 20,
                    height: StyleSheet.hairlineWidth,
                    backgroundColor: depthTokens.line,
                  }}
                />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={option.label}
                onPress={() => {
                  onClose();
                  option.onPress();
                }}
                style={({ pressed }) => ({
                  minHeight: 50,
                  paddingHorizontal: 20,
                  paddingVertical: 12,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <SymbolView
                  name={option.icon}
                  size={17}
                  tintColor={option.destructive ? depthTokens.bad : depthTokens.t2}
                />
                <AppText
                  style={{
                    fontSize: 16,
                    lineHeight: 21,
                    fontWeight: "500",
                    color: option.destructive ? depthTokens.bad : depthTokens.t1,
                    includeFontPadding: false,
                  }}
                >
                  {option.label}
                </AppText>
              </Pressable>
            </View>
          ))}
          <View
            style={{
              marginTop: 6,
              marginHorizontal: 20,
              height: StyleSheet.hairlineWidth,
              backgroundColor: depthTokens.line,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Cancel")}
            onPress={onClose}
            style={({ pressed }) => ({
              minHeight: 48,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <AppText
              style={{
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "600",
                color: depthTokens.t2,
                includeFontPadding: false,
              }}
            >
              {gt("Cancel")}
            </AppText>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
