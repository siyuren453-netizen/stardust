import type { MessageId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Sheet } from "../components/ui/Sheet";
import {
  filterConversationOutline,
  type MobileConversationOutlineItem,
} from "./conversationOutline";

export interface ConversationOutlineSheetProps {
  readonly items: ReadonlyArray<MobileConversationOutlineItem>;
  readonly onClose: () => void;
  readonly onSelectMessage: (messageId: MessageId) => void;
}

export function ConversationOutlineSheet(props: ConversationOutlineSheetProps) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const filteredItems = filterConversationOutline(props.items, query);
  const showSearch = props.items.length >= 5;

  const handleSelect = (item: MobileConversationOutlineItem) => {
    void Haptics.selectionAsync();
    props.onSelectMessage(item.messageId);
  };

  return (
    <Sheet
      title={gt("Conversation outline ({count})", { count: props.items.length })}
      onClose={props.onClose}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 32,
          gap: 10,
        }}
      >
        {showSearch ? (
          <View
            className="flex-row items-center gap-2 rounded-xl border border-input-border bg-input px-3 py-1.5"
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <SymbolView name="magnifyingglass" size={14} tintColorClassName="accent-icon-muted" />
            <AppTextInput
              value={query}
              onChangeText={setQuery}
              placeholder={gt("Search prompts or #number…")}
              placeholderTextColorClassName="accent-placeholder"
              className="min-w-0 flex-1 py-1 text-sm text-foreground"
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Clear search")}
                onPress={() => setQuery("")}
                hitSlop={6}
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={15}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {props.items.length === 0 ? (
          <View className="items-center gap-1.5 rounded-2xl border border-border-subtle bg-card px-5 py-8">
            <AppText textRole="body" className="font-t3-medium text-foreground">
              {gt("No prompts yet")}
            </AppText>
            <AppText textRole="caption" className="text-center text-foreground-muted">
              {gt("Your prompts will appear here by turn so you can jump back to any point.")}
            </AppText>
          </View>
        ) : filteredItems.length === 0 ? (
          <View className="items-center gap-2 rounded-2xl border border-border-subtle bg-card px-5 py-8">
            <AppText textRole="caption" className="text-foreground-muted">
              {gt("No matching prompts")}
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => setQuery("")}
              className="rounded-full bg-subtle px-3 py-1 active:opacity-75"
            >
              <AppText textRole="caption" className="font-t3-medium text-foreground">
                {gt("Clear filter")}
              </AppText>
            </Pressable>
          </View>
        ) : (
          <View className="gap-2">
            {filteredItems.map((item) => (
              <Pressable
                key={item.messageId}
                accessibilityRole="button"
                accessibilityLabel={gt("Jump to turn {index}: {summary}", {
                  index: item.index,
                  summary: item.summary,
                })}
                onPress={() => handleSelect(item)}
                className="flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-3 py-2.5 active:opacity-70"
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                <View className="min-w-[30px] items-center justify-center rounded-lg bg-subtle px-1.5 py-1">
                  <AppText
                    textRole="micro"
                    className="font-t3-semibold tabular-nums text-foreground-muted"
                  >
                    #{item.index}
                  </AppText>
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                  <AppText
                    textRole="body"
                    numberOfLines={2}
                    className="text-sm leading-5 text-foreground"
                  >
                    {item.summary}
                  </AppText>
                  <View className="flex-row items-center gap-2">
                    {item.timeLabel.length > 0 ? (
                      <AppText textRole="micro" className="tabular-nums text-foreground-secondary">
                        {item.timeLabel}
                      </AppText>
                    ) : null}
                    {item.attachmentCount > 0 ? (
                      <AppText textRole="micro" className="text-foreground-secondary">
                        {gt(
                          "{count, plural, one {· {count} attachment} other {· {count} attachments}}",
                          { count: item.attachmentCount },
                        )}
                      </AppText>
                    ) : null}
                  </View>
                </View>
                <SymbolView
                  name="chevron.right"
                  size={12}
                  tintColorClassName="accent-icon-subtle"
                />
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}
