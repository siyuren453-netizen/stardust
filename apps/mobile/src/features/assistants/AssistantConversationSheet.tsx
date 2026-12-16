import { useGT } from "gt-react-native";
import * as Haptics from "expo-haptics";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import {
  type AssistantConversationItem,
  type AssistantConversationStatus,
} from "../../custom/assistantProfiles";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance, MobileThemeVariables } from "../../lib/mobileTheme";

function ConversationStatusIcon(props: {
  readonly status: AssistantConversationStatus;
  readonly accentColor: string;
  readonly warnColor: string;
  readonly errorColor: string;
  readonly idleColor: string;
}) {
  switch (props.status) {
    case "running":
      return <SymbolView name="clock" size={17} tintColor={props.accentColor} />;
    case "waiting":
      return <SymbolView name="exclamationmark.triangle" size={17} tintColor={props.warnColor} />;
    case "error":
      return <SymbolView name="exclamationmark.circle" size={17} tintColor={props.errorColor} />;
    default:
      return <SymbolView name="bubble.left" size={17} tintColor={props.idleColor} />;
  }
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

  const depthTokens = getGlimmerDepthTokens(props.appearance, props.themeVariables);
  const vars = props.themeVariables;
  const primaryText = vars?.["--color-foreground"] ?? depthTokens.t1;
  const secondaryText = vars?.["--color-foreground-secondary"] ?? depthTokens.t2;
  const mutedText = vars?.["--color-foreground-muted"] ?? depthTokens.t3;
  const borderColor = vars?.["--color-border-subtle"] ?? depthTokens.line;
  const badgeBorderColor = vars?.["--color-border"] ?? depthTokens.t4;
  const cardBg = vars?.["--color-card"] ?? depthTokens.sheet;
  const accentColor =
    vars?.["--color-primary-text"] ?? vars?.["--color-primary"] ?? depthTokens.lampText;
  const accentBg = vars?.["--color-primary"] ?? depthTokens.accent;
  const accentInk = vars?.["--color-primary-foreground"] ?? depthTokens.accentFg;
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
                fontSize: 15,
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
              paddingHorizontal: 16,
              borderRadius: 22,
              backgroundColor: accentBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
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
                fontSize: 15,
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
            borderRadius: 22,
            backgroundColor: cardBg,
            overflow: "hidden",
          }}
        >
          {props.conversations.length === 0 ? (
            <View style={{ alignItems: "center", paddingHorizontal: 16, paddingVertical: 28 }}>
              <AppText style={{ fontSize: 15, color: secondaryText, includeFontPadding: false }}>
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
                      paddingVertical: 12,
                      paddingLeft: 16,
                      paddingRight: canDelete ? 8 : 16,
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
                      <ConversationStatusIcon
                        status={item.status}
                        accentColor={accentColor}
                        warnColor={warnColor}
                        errorColor={errorColor}
                        idleColor={mutedText}
                      />
                    </View>

                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          minWidth: 0,
                        }}
                      >
                        <AppText
                          numberOfLines={1}
                          style={{
                            flexShrink: 1,
                            fontSize: 17,
                            lineHeight: 22,
                            fontWeight: "600",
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
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: badgeBorderColor,
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <AppText
                              style={{
                                fontSize: 12,
                                lineHeight: 16,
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
                            fontSize: 13,
                            lineHeight: 18,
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
                              fontSize: 13,
                              lineHeight: 18,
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
