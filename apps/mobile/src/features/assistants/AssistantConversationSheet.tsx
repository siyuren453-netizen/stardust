import { useGT } from "gt-react-native";
import * as Haptics from "expo-haptics";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";
import { Sheet } from "../../components/ui/Sheet";
import {
  type AssistantConversationItem,
  type AssistantConversationStatus,
} from "../../custom/assistantProfiles";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";

function ConversationStatusDot(props: {
  readonly status: AssistantConversationStatus;
  readonly appearance: MobileThemeAppearance;
  readonly accentColor: string;
  readonly warnColor: string;
  readonly errorColor: string;
  readonly idleColor: string;
  readonly isRainyWindow: boolean;
}) {
  if (props.status === "running") {
    return <RunningStatusRing appearance={props.appearance} size={12} strokeWidth={1.7} />;
  }
  if (props.status === "waiting") {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: props.warnColor,
        }}
      />
    );
  }
  if (props.status === "error") {
    return (
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: props.errorColor,
        }}
      />
    );
  }
  return (
    <View
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        borderWidth: 1.5,
        borderColor: props.idleColor,
      }}
    />
  );
}

interface AssistantConversationSheetProps {
  readonly open: boolean;
  readonly assistantName: string;
  readonly conversations: ReadonlyArray<AssistantConversationItem>;
  readonly currentConversationId?: string | null | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow: boolean;
  readonly themeVariables?: MobileThemeVariables | undefined;
  readonly canOperate: boolean;
  readonly startingConversation?: boolean | undefined;
  readonly deletingConversationId?: string | null | undefined;
  readonly onSelectConversation: (conversationId: string) => void;
  readonly onStartNewConversation: () => void;
  readonly onDeleteConversation?: ((item: AssistantConversationItem) => void) | undefined;
  readonly onClose: () => void;
}

export function AssistantConversationSheet(props: AssistantConversationSheetProps) {
  const gt = useGT();
  if (!props.open) return null;

  const depthTokens = getGlimmerDepthTokens(props.appearance);
  const vars = props.isRainyWindow ? undefined : props.themeVariables;
  const primaryText = vars?.["--color-foreground"] ?? depthTokens.t1;
  const secondaryText = vars?.["--color-foreground-secondary"] ?? depthTokens.t2;
  const mutedText = vars?.["--color-foreground-muted"] ?? depthTokens.t3;
  const borderColor = vars?.["--color-border-subtle"] ?? depthTokens.line;
  const badgeBorderColor = vars?.["--color-border"] ?? depthTokens.t4;
  const cardBg = vars?.["--color-card"] ?? depthTokens.sheet;
  const accentColor =
    vars?.["--color-primary-text"] ?? vars?.["--color-primary"] ?? depthTokens.lampText;
  const accentBg = vars?.["--color-primary"] ?? depthTokens.accent;
  const accentInk = vars?.["--color-primary-foreground"] ?? "#FFFFFF";
  const selectedRowBg = props.isRainyWindow
    ? depthTokens.statusAccentBg
    : (vars?.["--color-subtle"] ?? depthTokens.seg);
  const warnColor = vars?.["--color-warning-foreground"] ?? depthTokens.statusWarnColor;
  const errorColor = vars?.["--color-danger-foreground"] ?? depthTokens.bad;
  const minTouchHeight = Platform.OS === "android" ? 48 : 44;
  const trimmedAssistantName = props.assistantName.trim();

  return (
    <Sheet title={trimmedAssistantName || gt("Conversation history")} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 36,
          gap: 14,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingHorizontal: 2,
          }}
        >
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "600",
                color: secondaryText,
              },
            ]}
          >
            {gt("Conversation history · {count}", { count: props.conversations.length })}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("New conversation")}
            disabled={!props.canOperate || props.startingConversation}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onStartNewConversation();
            }}
            style={({ pressed }) => ({
              minHeight: minTouchHeight,
              paddingHorizontal: 14,
              borderRadius: 22,
              backgroundColor: accentBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              opacity: !props.canOperate || props.startingConversation ? 0.55 : pressed ? 0.72 : 1,
            })}
          >
            {props.startingConversation ? (
              <AppActivityIndicator size="small" color={accentInk} />
            ) : (
              <SymbolView name="square.and.pencil" size={14} tintColor={accentInk} />
            )}
            <AppText
              style={{
                fontSize: 14,
                lineHeight: 18,
                fontWeight: "600",
                color: accentInk,
                includeFontPadding: false,
              }}
            >
              {gt("New conversation")}
            </AppText>
          </Pressable>
        </View>

        <View
          style={{
            borderRadius: 16,
            backgroundColor: cardBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor,
            overflow: "hidden",
          }}
        >
          {props.conversations.length === 0 ? (
            <View style={{ alignItems: "center", paddingHorizontal: 16, paddingVertical: 28 }}>
              <AppText style={{ fontSize: 14, color: secondaryText, includeFontPadding: false }}>
                {gt("No conversation history yet")}
              </AppText>
            </View>
          ) : (
            props.conversations.map((item, index) => {
              const isCurrent =
                props.currentConversationId != null && item.id === props.currentConversationId;
              const isDeleting = props.deletingConversationId === item.id;
              const canDelete =
                !item.isRoot && props.canOperate && props.onDeleteConversation !== undefined;
              const displayTitle =
                item.isRoot && item.title === "主对话" && trimmedAssistantName.length > 0
                  ? trimmedAssistantName
                  : item.title;
              const showRootBadge = item.isRoot && displayTitle !== "主对话";

              return (
                <View
                  key={item.id}
                  style={[
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      minHeight: Platform.OS === "android" ? 56 : 52,
                      backgroundColor: isCurrent ? selectedRowBg : undefined,
                    },
                    index > 0
                      ? {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: borderColor,
                        }
                      : undefined,
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    accessibilityLabel={
                      item.isRoot
                        ? gt("Open main conversation {title}", { title: displayTitle })
                        : gt("Open conversation {title}", { title: displayTitle })
                    }
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      props.onSelectConversation(item.id);
                    }}
                    style={({ pressed }) => ({
                      flex: 1,
                      minWidth: 0,
                      minHeight: minTouchHeight,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingVertical: 11,
                      paddingLeft: 14,
                      paddingRight: canDelete ? 6 : 14,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 16,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <ConversationStatusDot
                        status={item.status}
                        appearance={props.appearance}
                        accentColor={accentColor}
                        warnColor={warnColor}
                        errorColor={errorColor}
                        idleColor={mutedText}
                        isRainyWindow={props.isRainyWindow}
                      />
                    </View>

                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          minWidth: 0,
                        }}
                      >
                        <AppText
                          numberOfLines={1}
                          style={{
                            flexShrink: 1,
                            fontSize: 15,
                            lineHeight: 20,
                            fontWeight: isCurrent ? "600" : "500",
                            color: isCurrent ? accentColor : primaryText,
                            includeFontPadding: false,
                          }}
                        >
                          {displayTitle}
                        </AppText>
                        {showRootBadge ? (
                          <View
                            style={{
                              height: 20,
                              paddingHorizontal: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: badgeBorderColor,
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <AppText
                              style={{
                                fontSize: 11,
                                lineHeight: 14,
                                fontWeight: "500",
                                color: secondaryText,
                                includeFontPadding: false,
                              }}
                            >
                              {gt("Main conversation")}
                            </AppText>
                          </View>
                        ) : null}
                      </View>
                      {item.preview ? (
                        <AppText
                          numberOfLines={1}
                          style={{
                            fontSize: 12.5,
                            lineHeight: 17,
                            color: secondaryText,
                            includeFontPadding: false,
                          }}
                        >
                          {item.preview}
                        </AppText>
                      ) : null}
                    </View>

                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        flexShrink: 0,
                      }}
                    >
                      {item.relativeTime ? (
                        <AppText
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 12.5,
                              lineHeight: 17,
                              color: item.status === "running" ? accentColor : mutedText,
                            },
                          ]}
                        >
                          {item.relativeTime}
                        </AppText>
                      ) : null}
                      {isCurrent ? (
                        <SymbolView
                          name="checkmark"
                          size={14}
                          tintColor={accentColor}
                          weight="semibold"
                        />
                      ) : null}
                    </View>
                  </Pressable>

                  {canDelete ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Delete conversation {title}", {
                        title: displayTitle,
                      })}
                      disabled={props.deletingConversationId != null}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        props.onDeleteConversation?.(item);
                      }}
                      hitSlop={4}
                      style={({ pressed }) => ({
                        width: minTouchHeight,
                        height: minTouchHeight,
                        marginRight: 4,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity:
                          props.deletingConversationId != null && !isDeleting
                            ? 0.4
                            : pressed
                              ? 0.6
                              : 1,
                      })}
                    >
                      {isDeleting ? (
                        <AppActivityIndicator size="small" color={mutedText} />
                      ) : (
                        <SymbolView name="trash" size={15} tintColor={mutedText} />
                      )}
                    </Pressable>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </Sheet>
  );
}
